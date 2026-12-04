// Testa o site e a sincronia de ponta a ponta, com o banco na memória e a IA simulada.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { Bot } from "../../src/bot.ts";
import { Pastas } from "../../src/export.ts";
import { Acervo } from "../../src/store.ts";
import { Sincronizador } from "../../src/sync.ts";
import { memoria, redisRest } from "../lib/armazem.js";
import { criarSite } from "../lib/site.js";

const SENHA = "senha-de-teste-123";
const SEGREDO = "s".repeat(40);
const ORIGEM = "http://localhost:4310";

let chamadasDePrompt = 0;
let relogio, armazem, site, pasta, acervo, bot, sincronia, chamadasDeIdeias, falhaDasIdeias, envios, cookie;

const ia = {
  async criarPrompt(pedido) {
    chamadasDePrompt++;
    return { titulo: "Plano", prompt: `Sobre ${pedido.itens[0].titulo}`, perguntas: [] };
  },
  async analisar() {
    throw new Error("não usado");
  },
  async ideiasDaPasta(_pasta, itens) {
    chamadasDeIdeias++;
    if (falhaDasIdeias) throw new Error("fora do ar");
    return {
      visao_geral: "Doces.",
      ideias: [{ titulo: "Cardápio", como_fazer: "Junte tudo.", baseada_em: itens.map((i) => i.id) }],
      proximo_passo: "Testar.",
    };
  },
};

function requisicao(rota, { corpo, cabecalhos = {}, consulta = "", metodo } = {}) {
  return site(
    rota,
    new Request(`${ORIGEM}/api/${rota}${consulta}`, {
      method: metodo ?? (corpo ? "POST" : "GET"),
      headers: {
        ...(corpo ? { "content-type": "application/json", origin: ORIGEM } : {}),
        ...(cookie ? { cookie } : {}),
        ...cabecalhos,
      },
      body: corpo ? JSON.stringify(corpo) : undefined,
    }),
  );
}

async function entrar() {
  const resposta = await requisicao("entrar", { corpo: { senha: SENHA } });
  assert.equal(resposta.status, 200);
  cookie = resposta.headers.get("set-cookie").split(";")[0];
  return resposta;
}

const ver = async () => (await requisicao("dados")).json();
const pedir = (corpo) => requisicao("acoes", { corpo });

async function sincronizar() {
  for (let i = 0; i < 5; i++) {
    const denovo = await sincronia.ciclo();
    await bot.aguardar();
    if (!denovo) break;
  }
  await sincronia.ciclo();
}

async function novoVideo(titulo, pastaDoVideo = "Receitas", capa = "QUJD") {
  const item = acervo.criar({ url: `https://www.youtube.com/watch?v=${titulo}`, plataforma: "youtube" });
  const pronto = acervo.atualizar(item.id, { situacao: "pronto", titulo, resumo: "Resumo", pasta: pastaDoVideo });
  if (capa) acervo.salvarCapa(item.id, capa);
  acervo.atualizar(item.id, { arquivo: await new Pastas(path.join(pasta, "pastas")).gravar(pronto) });
  return item.id;
}

const criarSincronia = () =>
  new Sincronizador({
    url: ORIGEM,
    segredo: SEGREDO,
    acervo,
    bot,
    fetch: async (url, init) => {
      envios.push(JSON.parse(init.body));
      return site("sincronizar", new Request(url, init));
    },
  });

beforeEach(async () => {
  relogio = Date.now();
  armazem = memoria(() => relogio);
  site = criarSite({ armazem, senha: SENHA, segredo: SEGREDO, agora: () => relogio });
  pasta = await mkdtemp(path.join(tmpdir(), "site-teste-"));
  acervo = new Acervo(path.join(pasta, "acervo.db"));
  bot = new Bot({ acervo, pastas: new Pastas(path.join(pasta, "pastas")), ia, lerLink: async () => ({}) });
  chamadasDeIdeias = 0;
  falhaDasIdeias = false;
  envios = [];
  cookie = undefined;
  sincronia = criarSincronia();
});

afterEach(async () => {
  acervo.fechar();
  await rm(pasta, { recursive: true, force: true });
});

test("sem login não há leitura, capa nem pedidos", async () => {
  assert.equal((await requisicao("dados")).status, 401);
  assert.equal((await requisicao("capa", { consulta: "?id=1" })).status, 401);
  assert.equal((await pedir({ tipo: "apagar", item: 1 })).status, 401);
  cookie = `sessao=${relogio + 10_000}.${"0".repeat(64)}`;
  assert.equal((await requisicao("dados")).status, 401);
});

test("senha: cookie protegido, bloqueio por tentativas e sessão que expira", async () => {
  const resposta = await entrar();
  assert.match(resposta.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await requisicao("dados")).status, 200);
  relogio += 31 * 86_400_000;
  assert.equal((await requisicao("dados")).status, 401);

  cookie = undefined;
  const tentar = (senha) => requisicao("entrar", { corpo: { senha }, cabecalhos: { "x-real-ip": "1.2.3.4" } });
  for (let i = 0; i < 10; i++) assert.equal((await tentar("errada")).status, 401);
  assert.equal((await tentar(SENHA)).status, 429);
  relogio += 16 * 60_000;
  assert.equal((await tentar(SENHA)).status, 200);
});

test("trocar a senha encerra as sessões antigas", async () => {
  await entrar();
  site = criarSite({ armazem, senha: "outra-senha-bem-longa", segredo: SEGREDO, agora: () => relogio });
  assert.equal((await requisicao("dados")).status, 401);
});

test("recusa pedidos de outra origem e a sincronia sem o segredo", async () => {
  await entrar();
  const outra = await requisicao("acoes", {
    corpo: { tipo: "ideias", pasta: "X" },
    cabecalhos: { origin: "https://malicioso.example" },
  });
  assert.equal(outra.status, 403);
  for (const authorization of ["", "Bearer errado", `Bearer ${SENHA}`]) {
    const r = await requisicao("sincronizar", { corpo: { entradas: [] }, cabecalhos: { authorization } });
    assert.equal(r.status, 401);
  }
});

test("a cópia chega ao site, sem caminhos de arquivos, com capa", async () => {
  const id = await novoVideo("bolo");
  await sincronizar();
  await entrar();
  const dados = await ver();
  assert.equal(dados.itens[0].titulo, "bolo");
  assert.ok(!("arquivo" in dados.itens[0]));
  assert.ok(dados.vistoEm);
  const capa = await requisicao("capa", { consulta: `?id=${id}` });
  assert.equal(capa.headers.get("content-type"), "image/jpeg");
  assert.equal(Buffer.from(await capa.arrayBuffer()).toString(), "ABC");

  envios = [];
  await sincronia.ciclo();
  assert.deepEqual(envios[0].entradas, [], "nada mudou, nada é reenviado");
});

test("mover e apagar pelo site são aplicados no computador", async () => {
  const a = await novoVideo("bolo");
  const b = await novoVideo("torta");
  await sincronizar();
  await entrar();

  await pedir({ tipo: "mover", item: a, pasta: "Doces" });
  await pedir({ tipo: "mover", item: a, pasta: "Natal" });
  await pedir({ tipo: "apagar", item: b });
  assert.equal((await ver()).acoes.length, 2, "o pedido mais novo substitui o anterior");
  const arquivoDeB = path.join(pasta, "pastas", acervo.obter(b).arquivo);

  await sincronizar();
  assert.equal(acervo.obter(a).pasta, "Natal");
  assert.equal(acervo.obter(b), undefined);
  assert.ok(!existsSync(arquivoDeB));
  const dados = await ver();
  assert.deepEqual(dados.itens.map((i) => [i.id, i.pasta]), [[a, "Natal"]]);
  assert.deepEqual(dados.acoes, []);
  assert.deepEqual(dados.avisos, []);
  assert.equal((await requisicao("capa", { consulta: `?id=${b}` })).status, 404);
});

test("pedido espera o fim da análise", async () => {
  const id = await novoVideo("bolo");
  await sincronizar();
  await entrar();
  acervo.atualizar(id, { situacao: "processando" });
  await pedir({ tipo: "apagar", item: id });
  await sincronizar();
  assert.ok(acervo.obter(id));
  assert.equal((await ver()).acoes.length, 1);
  acervo.atualizar(id, { situacao: "pronto" });
  await sincronizar();
  assert.equal(acervo.obter(id), undefined);
});

test("ideias pedidas pelo site são geradas uma única vez", async () => {
  await novoVideo("bolo");
  await sincronizar();
  await entrar();
  await pedir({ tipo: "ideias", pasta: "Receitas" });
  await pedir({ tipo: "ideias", pasta: "Receitas" });
  assert.equal((await ver()).acoes.length, 1);
  await sincronizar();
  await sincronizar();
  assert.equal(chamadasDeIdeias, 1);
  const dados = await ver();
  assert.equal(dados.ideias.Receitas[0].proximo_passo, "Testar.");
  assert.deepEqual(dados.acoes, []);
});

test("reinício no meio das ideias não cobra de novo, e a falha aparece", async (t) => {
  t.mock.method(console, "error", () => {});
  await novoVideo("bolo");
  await sincronizar();
  await entrar();
  await pedir({ tipo: "ideias", pasta: "Receitas" });
  const [acao] = (await ver()).acoes;
  acervo.iniciarAcao(acao.id);
  await sincronizar();
  assert.equal(chamadasDeIdeias, 0);
  assert.match((await ver()).avisos[0].erro, /interrompidas/);

  falhaDasIdeias = true;
  await pedir({ tipo: "ideias", pasta: "Receitas" });
  await sincronizar();
  assert.match((await ver()).avisos[0].erro, /fora do ar/);
});

test("pedidos inválidos são recusados", async () => {
  await entrar();
  for (const corpo of [
    { tipo: "executar" },
    { tipo: "apagar" },
    { tipo: "apagar", item: "1" },
    { tipo: "mover", item: 1, pasta: " " },
    { tipo: "ideias", pasta: "x".repeat(41) },
  ]) {
    assert.equal((await pedir(corpo)).status, 400, JSON.stringify(corpo));
  }
  assert.equal((await pedir({ tipo: "apagar", item: 99 })).status, 404);
});

test("se o banco do site for zerado, o bot reenvia tudo", async () => {
  await novoVideo("bolo");
  await sincronizar();
  armazem = memoria(() => relogio);
  site = criarSite({ armazem, senha: SENHA, segredo: SEGREDO, agora: () => relogio });
  await sincronizar();
  await entrar();
  assert.equal((await ver()).itens.length, 1);
});

test("ao reiniciar o bot, o site remove o que não existe mais", async () => {
  const a = await novoVideo("bolo");
  await novoVideo("torta");
  await sincronizar();
  acervo.apagar(a);
  sincronia = criarSincronia();
  await sincronizar();
  await entrar();
  assert.deepEqual((await ver()).itens.map((i) => i.titulo), ["torta"]);
});

test("acervos grandes são enviados em partes", async () => {
  for (let i = 0; i < 30; i++) await novoVideo(`v${i}`, "Receitas", "A".repeat(100_000));
  await sincronia.ciclo();
  assert.ok(envios.length >= 3);
  assert.ok(envios.every((e) => JSON.stringify(e).length < 1_300_000));
  await entrar();
  assert.equal((await ver()).itens.length, 30);
});

test("o endereço do site precisa ser seguro", () => {
  assert.throws(() => new Sincronizador({ url: "http://exemplo.com", segredo: SEGREDO, acervo, bot }), /https/);
});

test("o cliente Redis usa o formato de pipeline", async () => {
  let pedido;
  const redis = redisRest("https://redis.example/", "t", async (url, init) => {
    pedido = { url, corpo: JSON.parse(init.body), auth: init.headers.authorization };
    return Response.json([{ result: "OK" }, { result: ["a", "1"] }]);
  });
  assert.deepEqual(await redis.executar([["SET", "k", 1], ["HGETALL", "h"]]), ["OK", ["a", "1"]]);
  assert.equal(pedido.url, "https://redis.example/pipeline");
  assert.equal(pedido.auth, "Bearer t");
  const quebrado = redisRest("https://redis.example", "t", async () => Response.json([{ error: "ERR x" }]));
  await assert.rejects(quebrado.executar([["GET", "k"]]), /ERR x/);
});

test("prompt pedido pelo site é gerado uma vez e aparece no item", async () => {
  const id = await novoVideo("bolo");
  await sincronizar();
  await entrar();
  chamadasDePrompt = 0;
  await pedir({ tipo: "prompt", item: id });
  await pedir({ tipo: "prompt", item: id });
  await pedir({ tipo: "mover", item: id, pasta: "Doces" });
  assert.equal((await ver()).acoes.length, 2, "mover não substitui o prompt");
  await sincronizar();
  await sincronizar();
  assert.equal(chamadasDePrompt, 1);
  const dados = await ver();
  assert.equal(dados.itens[0].prompts[0].prompt, "Sobre bolo");
  assert.deepEqual(dados.acoes, []);
});

test("andamento marcado pelo site é aplicado no computador", async () => {
  const id = await novoVideo("bolo");
  await sincronizar();
  await entrar();
  assert.equal((await pedir({ tipo: "status", item: id, status: "qualquer" })).status, 400);
  await pedir({ tipo: "mover", item: id, pasta: "Doces" });
  await pedir({ tipo: "status", item: id, status: "quero" });
  await pedir({ tipo: "status", item: id, status: "feito" });
  assert.equal((await ver()).acoes.length, 2, "o status novo substitui só o status anterior");
  await sincronizar();
  const dados = await ver();
  assert.equal(dados.itens[0].status, "feito");
  assert.equal(dados.itens[0].pasta, "Doces");
  assert.deepEqual(dados.acoes, []);
});
