import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Inteligencia, PedidoDeAnalise, PedidoDePrompt } from "../src/ai.ts";
import { Bot } from "../src/bot.ts";
import { Pastas } from "../src/export.ts";
import { extrairLinks, normalizarLink } from "../src/links.ts";
import { Acervo, type Item, nomeDePasta } from "../src/store.ts";
import { DatabaseSync } from "node:sqlite";
import { resumoDoAcervo } from "../src/ai.ts";
import { materialVazio, type Material, textoDeVtt } from "../src/video.ts";

test("normaliza links das quatro plataformas e remove rastreadores", () => {
  const youtube = "https://www.youtube.com/watch?v=abc123XYZ_-";
  assert.equal(normalizarLink("https://youtu.be/abc123XYZ_-?si=x")?.url, youtube);
  assert.equal(normalizarLink("https://m.youtube.com/shorts/abc123XYZ_-?feature=share")?.url, youtube);
  assert.equal(
    normalizarLink("https://www.instagram.com/reel/C1a2b3/?igsh=zzz")?.url,
    "https://www.instagram.com/reel/C1a2b3/",
  );
  assert.equal(normalizarLink("https://vm.tiktok.com/ZMabc/")?.plataforma, "tiktok");
  assert.equal(normalizarLink("https://fb.watch/abc/")?.plataforma, "facebook");
  assert.equal(
    normalizarLink("https://www.facebook.com/watch/?v=123&mibextid=a")?.url,
    "https://www.facebook.com/watch/?v=123",
  );
});

test("recusa endereços fora das plataformas", () => {
  for (const ruim of [
    "https://exemplo.com/video",
    "https://youtube.com.exemplo.com/watch?v=abc123",
    "https://exemplo.com/?u=https://youtube.com/watch",
    "https://user@youtube.com/watch?v=abc123",
    "http://localhost:8080/youtube.com",
    "https://l.facebook.com/l.php?u=http://127.0.0.1",
    "https://www.youtube.com/redirect?q=http://127.0.0.1",
    "file:///etc/passwd",
    "https://www.instagram.com/",
  ]) {
    assert.equal(normalizarLink(ruim), null, ruim);
  }
});

test("separa links e anotação, com ou sem https", () => {
  const r = extrairLinks("olha isso (https://youtu.be/abc123XYZ), usar no natal www.tiktok.com/@a/video/9.");
  assert.deepEqual(r.links.map((l) => l.plataforma), ["youtube", "tiktok"]);
  assert.match(r.nota, /usar no natal/);
  assert.doesNotMatch(r.nota, /youtu|tiktok/);
  assert.equal(extrairLinks("fale com fulano@youtube.com/x").links.length, 0);
});

test("limpa legendas automáticas repetidas", () => {
  const vtt = "WEBVTT\nKind: captions\n\n00:00.000 --> 00:01.000\nolá <c>pessoal</c>\n\n00:01.000 --> 00:02.000\nolá pessoal\nhoje &amp; amanhã\n";
  assert.equal(textoDeVtt(vtt), "olá pessoal hoje & amanhã");
});

test("nomes de pasta não escapam do diretório", () => {
  assert.equal(nomeDePasta("../../etc"), "Etc");
  assert.equal(nomeDePasta("  receitas/doces  "), "Receitas doces");
  assert.equal(nomeDePasta("..."), "Diversos");
});

let pasta: string;
let acervo: Acervo;
let bot: Bot;
let respostas: string[];
let pedidos: PedidoDeAnalise[];
let material: Material;
let falhaDaIA: Error | undefined;
const responder = async (t: string) => void respostas.push(t);

let pedidosDePrompt: PedidoDePrompt[] = [];

let perguntas: { pergunta: string; ids: number[] }[] = [];

const ia: Inteligencia = {
  async perguntar(pergunta, itens) {
    perguntas.push({ pergunta, ids: itens.map((i) => i.id) });
    if (falhaDaIA) throw falhaDaIA;
    return { resposta: "Você salvou o #1.", itens: [1, 1, 99] };
  },
  async criarPrompt(pedido) {
    pedidosDePrompt.push(pedido);
    return { titulo: "Plano", prompt: "Você é um consultor. *Ajude* <já>.", perguntas: ["Qual o orçamento?"] };
  },
  async analisar(pedido) {
    if (falhaDaIA) throw falhaDaIA;
    pedidos.push(pedido);
    return {
      titulo: "Bolo de pote",
      resumo: "Ensina um bolo de pote.",
      categoria: "receitas",
      tags: ["bolo"],
      pontos_principais: ["Use leite morno"],
      ideias: [{ titulo: "Vender no natal", como_fazer: "Monte um kit." }],
    };
  },
  async ideiasDaPasta(_pasta, itens) {
    return {
      visao_geral: "Doces.",
      ideias: [{ titulo: "Cardápio", como_fazer: "Junte tudo.", baseada_em: itens.map((i) => i.id) }],
      proximo_passo: "Testar uma receita.",
    };
  },
};

beforeEach(async () => {
  pasta = await mkdtemp(path.join(tmpdir(), "acervo-teste-"));
  acervo = new Acervo(path.join(pasta, "acervo.db"));
  respostas = [];
  pedidos = [];
  pedidosDePrompt = [];
  perguntas = [];
  falhaDaIA = undefined;
  material = { ...materialVazio(), legenda: "receita", quadros: ["AAAA"] };
  bot = new Bot({ acervo, pastas: new Pastas(path.join(pasta, "pastas")), ia, lerLink: async () => material });
});

afterEach(async () => {
  acervo.fechar();
  await rm(pasta, { recursive: true, force: true });
});

async function mandar(texto: string): Promise<string> {
  respostas = [];
  await bot.texto(texto, responder);
  await bot.aguardar();
  return respostas.join("\n---\n");
}

const ficha = (id: number) => readFile(path.join(pasta, "pastas", acervo.obter(id)!.arquivo), "utf8");

test("salva um link, cria a pasta e a ficha com ideias", async () => {
  const resposta = await mandar("https://youtu.be/abc123XYZ para o natal");
  assert.match(resposta, /Bolo de pote/);
  assert.match(resposta, /Vender no natal/);
  assert.equal(acervo.obter(1)?.pasta, "Receitas");
  assert.equal(pedidos[0]?.nota, "para o natal");
  assert.match(await ficha(1), /Ideias de uso/);
  assert.match(await mandar("https://www.youtube.com/watch?v=abc123XYZ"), /já está no acervo/);
  assert.equal(pedidos.length, 1);
});

test("comandos de pasta, busca, mover, ideias e apagar", async () => {
  await mandar("https://youtu.be/abc123XYZ");
  assert.match(await mandar("Pastas"), /1\. Receitas \(1\)/);
  assert.match(await mandar("ver receitas"), /#1 Bolo de pote/);
  assert.match(await mandar("ver 1"), /#1 Bolo de pote/);
  assert.match(await mandar("buscar LEITE"), /#1/);
  assert.match(await mandar("ideias Receitas"), /Próximo passo/);
  assert.match(await readFile(path.join(pasta, "pastas", "Receitas", "_ideias.md"), "utf8"), /Cardápio/);

  const antiga = path.join(pasta, "pastas", acervo.obter(1)!.arquivo);
  await mandar("mover 1 Natal");
  assert.equal(acervo.obter(1)?.pasta, "Natal");
  assert.ok(!existsSync(antiga));
  assert.match(await ficha(1), /Bolo de pote/);

  const nova = path.join(pasta, "pastas", acervo.obter(1)!.arquivo);
  await mandar("apagar 1");
  assert.equal(acervo.obter(1), undefined);
  assert.ok(!existsSync(nova));
});

test("frases comuns não são tratadas como comando nem apagam nada", async () => {
  await mandar("https://youtu.be/abc123XYZ");
  for (const recado of ["comprar leite", "apagar 1 foto antiga", "ajuda a mãe amanhã", "mover 1", "abrir conta"]) {
    assert.equal(await mandar(recado), "", recado);
  }
  assert.ok(acervo.obter(1));
});

test("link ilegível fica pendente e pode ser descrito", async () => {
  material = { ...materialVazio(), avisos: ["a plataforma exigiu login ou bloqueou o acesso"] };
  const resposta = await mandar("https://www.instagram.com/reel/C1a2b3/");
  assert.match(resposta, /exigiu login/);
  assert.match(resposta, /descrever 1/);
  assert.equal(acervo.obter(1)?.situacao, "pendente");
  assert.equal(pedidos.length, 0);

  await mandar("descrever 1 receita de bolo no pote");
  assert.equal(acervo.obter(1)?.situacao, "pronto");
  assert.equal(acervo.obter(1)?.pasta, "Receitas");
  assert.equal(acervo.obter(1)?.base, "sua anotação");
});

test("arquivo de vídeo com #número completa o link pendente", async () => {
  material = materialVazio();
  await mandar("https://www.instagram.com/reel/C1a2b3/");
  await bot.video("#1", async () => ({ ...materialVazio(), quadros: ["AAAA"] }), responder);
  await bot.aguardar();
  assert.equal(acervo.obter(1)?.situacao, "pronto");
  assert.equal(acervo.obter(2), undefined);
});

test("falha da IA mantém o link salvo e permite tentar de novo", async (t) => {
  t.mock.method(console, "error", () => {});
  falhaDaIA = new Error("fora do ar");
  assert.match(await mandar("https://youtu.be/abc123XYZ"), /fora do ar/);
  assert.equal(acervo.obter(1)?.situacao, "pendente");
  falhaDaIA = undefined;
  await mandar("tentar 1");
  assert.equal(acervo.obter(1)?.situacao, "pronto");

  falhaDaIA = new Error("fora do ar");
  assert.match(await mandar("tentar 1"), /análise anterior foi mantida/);
  assert.equal(acervo.obter(1)?.situacao, "pronto");
});

test("o perfil chega à IA e o acervo sobrevive ao reinício", async () => {
  await mandar("perfil sou confeiteira");
  await mandar("https://youtu.be/abc123XYZ");
  assert.equal(pedidos[0]?.perfil, "sou confeiteira");
  acervo.fechar();
  acervo = new Acervo(path.join(pasta, "acervo.db"));
  assert.equal(acervo.obter(1)?.titulo, "Bolo de pote");
});

test("links de compartilhamento são trocados pelo endereço real e não duplicam o vídeo", async () => {
  const resolvidos: string[] = [];
  bot = new Bot({
    acervo,
    pastas: new Pastas(path.join(pasta, "pastas")),
    ia,
    lerLink: async () => material,
    resolverLink: async (link) => {
      resolvidos.push(link.url);
      return { ...link, url: "https://www.instagram.com/reel/DgdeOSpimye/" };
    },
  });
  await mandar("https://www.instagram.com/share/BAc8aighoj");
  assert.equal(acervo.obter(1)?.url, "https://www.instagram.com/reel/DgdeOSpimye/");
  assert.match(await mandar("https://www.instagram.com/share/OUTRO"), /já está no acervo/);
  assert.equal(pedidos.length, 1);
  assert.equal(resolvidos.length, 2);
});

test("uma ideia escrita é guardada, mesmo com link no meio", async () => {
  const resposta = await mandar("ideia vender kits de café\ncomo este https://youtu.be/abc123XYZ");
  assert.match(resposta, /prompt 1/);
  const item = acervo.obter(1)!;
  assert.equal(item.plataforma, "ideia");
  assert.equal(item.url, null);
  assert.match(item.nota, /kits de café\ncomo este/);
  assert.equal(item.base, "sua anotação");
  assert.equal(pedidos.length, 1);
  await mandar("tentar 1");
  assert.equal(pedidos.length, 2);
  assert.match(await mandar("ideia"), /depois do comando/);
});

test("prompt junta itens, é entregue em bloco para copiar e melhora com respostas", async () => {
  await mandar("ideia vender kits de café");
  await mandar("https://youtu.be/abc123XYZ");
  const resposta = await mandar("prompt 1 2 para instagram");
  assert.match(resposta, /```\nVocê é um consultor/);
  assert.match(resposta, /prompt 1 2/);
  assert.equal(pedidosDePrompt[0]?.itens.length, 2);
  assert.equal(pedidosDePrompt[0]?.detalhes, "para instagram");
  assert.equal(pedidosDePrompt[0]?.anterior, undefined);
  await mandar("prompt 1 orçamento de 500 reais");
  assert.match(pedidosDePrompt[1]?.anterior ?? "", /consultor/);
  assert.equal(acervo.promptsPorItem().get(1)?.length, 2);
  assert.match(await mandar("prompt 99"), /Não existe/);
  assert.match(await mandar("prompt"), /número/);
  assert.equal(pedidosDePrompt.length, 2);
  await mandar("apagar 1");
  assert.equal(acervo.promptsPorItem().get(1), undefined);
});

test("foto sem link vira item e a página bloqueada pede um print", async () => {
  await bot.imagem("quero revender", async () => ({ ...materialVazio(), quadros: ["AAAA"], capa: "AAAA" }), responder);
  await bot.aguardar();
  assert.equal(acervo.obter(1)?.plataforma, "foto");
  assert.equal(acervo.obter(1)?.base, "imagem, sua anotação");

  material = { ...materialVazio(), avisos: ["a loja não deixou ler a página automaticamente"] };
  const resposta = await mandar("https://shopee.com.br/produto-i.1.2?utm_source=x");
  assert.match(resposta, /enviar um print com a legenda \*#2\*/);
  assert.equal(acervo.obter(2)?.plataforma, "shopee");
  await bot.imagem("#2", async () => ({ ...materialVazio(), quadros: ["AAAA"] }), responder);
  await bot.aguardar();
  assert.equal(acervo.obter(2)?.situacao, "pronto");
});

test("pergunta consulta o acervo, mesmo com link no texto, e só cita itens que existem", async () => {
  assert.match(await mandar("pergunta o que salvei?"), /ainda não tem itens/);
  await mandar("ideia vender kits de café");
  const resposta = await mandar("pergunta tem algo como https://youtu.be/abc123XYZ sobre café?");
  assert.deepEqual(perguntas, [{ pergunta: "tem algo como https://youtu.be/abc123XYZ sobre café?", ids: [1] }]);
  assert.equal(acervo.todos().length, 1);
  assert.match(resposta, /Você salvou o #1/);
  assert.equal(resposta.match(/^#1 /gm)?.length, 1);
  assert.doesNotMatch(resposta, /#99/);
  assert.match(await mandar("pergunta"), /depois do comando/);
});

test("andamento: ideia nasce como quero fazer e muda pelos comandos", async () => {
  await mandar("ideia vender kits de café");
  assert.equal(acervo.obter(1)?.status, "quero");
  assert.match(await mandar("fazendo 1 99"), /#1 🚧 Fazendo[\s\S]*Não existe o item #99/);
  assert.match(await mandar("status"), /Fazendo\* \(1\)\n#1/);
  assert.match(await readFile(path.join(pasta, "pastas", acervo.obter(1)!.arquivo), "utf8"), /Status: 🚧 Fazendo/);
  await mandar("feito #1");
  assert.equal(acervo.obter(1)?.status, "feito");
  await mandar("quero fazer 1");
  assert.equal(acervo.obter(1)?.status, "quero");
  await mandar("desmarcar 1");
  assert.equal(acervo.obter(1)?.status, "");
  assert.match(await mandar("status"), /Nada marcado/);
  assert.equal(await mandar("feito com muito carinho"), "");
});

test("banco antigo ganha a coluna de andamento sem perder itens", () => {
  const arquivo = path.join(pasta, "antigo.db");
  const velho = new DatabaseSync(arquivo);
  velho.exec(`CREATE TABLE itens (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT UNIQUE, plataforma TEXT NOT NULL,
    situacao TEXT NOT NULL DEFAULT 'pronto', titulo TEXT NOT NULL DEFAULT '', resumo TEXT NOT NULL DEFAULT '',
    pasta TEXT NOT NULL DEFAULT 'X', tags TEXT NOT NULL DEFAULT '[]', pontos TEXT NOT NULL DEFAULT '[]',
    ideias TEXT NOT NULL DEFAULT '[]', nota TEXT NOT NULL DEFAULT '', base TEXT NOT NULL DEFAULT '',
    arquivo TEXT NOT NULL DEFAULT '', criadoEm TEXT NOT NULL);
    INSERT INTO itens (plataforma, titulo, criadoEm) VALUES ('youtube', 'antigo', '2026-01-01');`);
  velho.close();
  for (let vez = 0; vez < 2; vez++) {
    const novo = new Acervo(arquivo);
    assert.equal(novo.obter(1)?.titulo, "antigo");
    assert.equal(novo.obter(1)?.status, "");
    novo.fechar();
  }
});

test("resumo para perguntas prioriza o que tem a ver quando não cabe tudo", () => {
  const item = (id: number, titulo: string) =>
    ({ id, titulo, plataforma: "youtube", pasta: "P", status: "", criadoEm: "2026-01-01", resumo: "x".repeat(200), pontos: [], tags: [], nota: "" }) as unknown as Item;
  const r = resumoDoAcervo("receita de café", [item(1, "café coado"), item(2, "motor"), item(3, "pintura")], 450);
  assert.deepEqual(r.itens.map((i) => i.id), [1]);
  assert.equal(r.deFora, 2);
});
