// Simula a API do Telegram; nada é enviado de verdade.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Bot, LeitorDeArquivo, Responder } from "../src/bot.ts";
import { Acervo } from "../src/store.ts";
import { type Atualizacao, dividir, type Mensagem, paraHtml, Telegram } from "../src/telegram.ts";

const TOKEN = "123:SEGREDO";
let pasta: string;
let acervo: Acervo;
let chamadas: { metodo: string; corpo: any }[];
let textos: string[];
let videos: string[];
let respostasDaApi: Record<string, unknown[]>;

const fotos: string[] = [];
const bot = {
  async imagem(legenda: string, _ler: LeitorDeArquivo, responder: Responder) {
    fotos.push(legenda);
    await responder("imagem ok");
  },
  async texto(texto: string, responder: Responder) {
    textos.push(texto);
    if (texto !== "xyz") await responder("ok");
  },
  async video(legenda: string, _ler: LeitorDeArquivo, responder: Responder) {
    videos.push(legenda);
    await responder("vídeo ok");
  },
} as unknown as Bot;

const apiSimulada: typeof fetch = async (url, init) => {
  const metodo = String(url).split("/").at(-1)!;
  chamadas.push({ metodo, corpo: JSON.parse(String(init?.body)) });
  return Response.json(respostasDaApi[metodo]?.shift() ?? { ok: true, result: {} });
};

const criar = (permitidos: number[] = []) =>
  new Telegram({ token: TOKEN, bot, acervo, permitidos, fetch: apiSimulada });

const de = (id: number, mensagem: Partial<Mensagem>, update_id = 1): Atualizacao => ({
  update_id,
  message: { chat: { id, type: "private" }, from: { id }, ...mensagem },
});

const enviados = () => chamadas.filter((c) => c.metodo === "sendMessage").map((c) => c.corpo);

beforeEach(async () => {
  pasta = await mkdtemp(path.join(tmpdir(), "telegram-teste-"));
  acervo = new Acervo(path.join(pasta, "acervo.db"));
  chamadas = [];
  textos = [];
  videos = [];
  respostasDaApi = {};
});

afterEach(async () => {
  acervo.fechar();
  await rm(pasta, { recursive: true, force: true });
});

test("só o código correto vincula o dono, e estranhos ficam sem resposta", async (t) => {
  t.mock.method(console, "log", () => {});
  const telegram = criar();
  const codigo = telegram.codigo!;
  assert.match(codigo, /^[0-9a-f]{24}$/);
  for (const texto of ["/start", "/start errado", "https://youtu.be/abc123XYZ", codigo]) {
    await telegram.tratar(de(7, { text: texto }));
  }
  assert.equal(chamadas.length, 0);
  assert.equal(textos.length, 0);

  await telegram.tratar(de(7, { text: `/start ${codigo}` }));
  assert.match(enviados()[0].text, /agora é seu/);
  chamadas = [];
  await telegram.tratar(de(8, { text: `/start ${codigo}` }));
  await telegram.tratar(de(8, { text: "pastas" }));
  assert.equal(chamadas.length, 0);

  const reiniciado = criar();
  assert.equal(reiniciado.codigo, undefined);
  await reiniciado.tratar(de(7, { text: "pastas" }));
  assert.deepEqual(textos, ["pastas"]);
});

test("lista de usuários dispensa o código; grupos são ignorados", async () => {
  const telegram = criar([5]);
  assert.equal(telegram.codigo, undefined);
  await telegram.tratar({ update_id: 1, message: { chat: { id: -9, type: "group" }, from: { id: 5 }, text: "pastas" } });
  await telegram.tratar(de(6, { text: "pastas" }));
  assert.equal(chamadas.length, 0);
  await telegram.tratar(de(5, { text: "/pastas@meu_bot" }));
  assert.deepEqual(textos, ["/pastas"]);
});

test("ajuda no /start, aviso quando não entende e links escondidos", async () => {
  const telegram = criar([5]);
  await telegram.tratar(de(5, { text: "/start" }));
  assert.match(enviados()[0].text, /Seu acervo de ideias/);
  await telegram.tratar(de(5, { text: "xyz" }));
  assert.match(enviados()[1].text, /Não entendi/);
  await telegram.tratar(
    de(5, { caption: "veja aqui", caption_entities: [{ type: "text_link", url: "https://youtu.be/abc123XYZ" }] }),
  );
  assert.equal(textos.at(-1), "veja aqui https://youtu.be/abc123XYZ");
});

test("vídeos: aceita até 20 MB e ainda salva o link de um arquivo grande", async () => {
  const telegram = criar([5]);
  await telegram.tratar(de(5, { caption: "#1", video: { file_id: "a", file_size: 1000 } }));
  await telegram.tratar(de(5, { caption: "#2", document: { file_id: "b", mime_type: "video/mp4" } }));
  assert.deepEqual(videos, ["#1", "#2"]);
  await telegram.tratar(
    de(5, { caption: "https://youtu.be/abc123XYZ", video: { file_id: "c", file_size: 30 * 1024 * 1024 } }),
  );
  assert.equal(videos.length, 2);
  assert.ok(enviados().some((c) => /20 MB/.test(c.text)));
  assert.deepEqual(textos, ["https://youtu.be/abc123XYZ"]);
});

test("avança o ponteiro e não repete mensagens", async () => {
  respostasDaApi.getUpdates = [{ ok: true, result: [de(5, { text: "pastas" }, 41)] }, { ok: true, result: [] }];
  await criar([5]).rodada(0);
  await criar([5]).rodada(0);
  const pedidos = chamadas.filter((c) => c.metodo === "getUpdates").map((c) => c.corpo.offset);
  assert.deepEqual(pedidos, [0, 42]);
  assert.deepEqual(textos, ["pastas"]);
});

test("espera e reenvia quando o Telegram pede calma", async () => {
  respostasDaApi.sendMessage = [{ ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 0.01 } }];
  await criar([5]).enviar(5, "oi");
  assert.equal(enviados().length, 2);
});

test("o token não aparece no log de erros", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  respostasDaApi.getUpdates = [{ ok: true, result: [de(5, { text: "pastas" })] }];
  const quebrado = { texto: async () => { throw new Error(`falhou em /bot${TOKEN}/x`); } } as unknown as Bot;
  await new Telegram({ token: TOKEN, bot: quebrado, acervo, permitidos: [5], fetch: apiSimulada }).rodada(0);
  const saida = log.mock.calls.flatMap((c) => c.arguments).join(" ");
  assert.match(saida, /<token>/);
  assert.doesNotMatch(saida, /SEGREDO/);
});

test("formata negrito sem estragar links nem HTML", () => {
  assert.equal(paraHtml("*#1 Bolo <b> & cia*"), "<b>#1 Bolo &lt;b&gt; &amp; cia</b>");
  assert.equal(paraHtml("1. *Vender*: 2 * 3 * 4"), "1. <b>Vender</b>: 2 * 3 * 4");
  assert.equal(paraHtml("_Analisei: imagens_"), "<i>Analisei: imagens</i>");
  const link = "https://www.youtube.com/watch?v=_a_b*c*";
  assert.equal(paraHtml(link), link);
});

test("divide textos longos sem perder conteúdo", () => {
  const texto = Array.from({ length: 900 }, (_, i) => `linha ${i}`).join("\n");
  const partes = dividir(texto);
  assert.ok(partes.length > 1 && partes.every((p) => p.length <= 4000));
  assert.equal(partes.join("\n"), texto);
  assert.deepEqual(dividir("a".repeat(9000)).map((p) => p.length), [4000, 4000, 1000]);
});

const respostas = () => enviados().map((c) => c.text);

/** Telegram cuja internet pode cair; só registra o que realmente chegou. */
function comInternet(estado: { falhas: number }) {
  const entregues: string[] = [];
  const buscar: typeof fetch = async (url, init) => {
    if (estado.falhas > 0) {
      estado.falhas--;
      throw new TypeError("fetch failed");
    }
    if (String(url).endsWith("sendMessage")) entregues.push(JSON.parse(String(init?.body)).text);
    return Response.json({ ok: true, result: String(url).endsWith("getUpdates") ? [] : {} });
  };
  const telegram = new Telegram({ token: TOKEN, bot, acervo, permitidos: [5], fetch: buscar, pausasDeEnvio: [1, 1] });
  return { telegram, entregues };
}

test("uma queda curta é superada na mesma hora, sem repetir a mensagem", async () => {
  const { telegram, entregues } = comInternet({ falhas: 2 });
  await telegram.enviar(5, "oi");
  assert.deepEqual(entregues, ["oi"]);
  assert.equal(acervo.proximoEnvio(), undefined);
});

test("sem internet a resposta fica guardada e sai em ordem depois, mesmo após reiniciar", async (t) => {
  t.mock.method(console, "warn", () => {});
  const caido = comInternet({ falhas: 1000 });
  await caido.telegram.enviar(5, "primeira");
  await caido.telegram.enviar(5, "segunda");
  assert.deepEqual(caido.entregues, []);

  const voltou = comInternet({ falhas: 0 });
  await voltou.telegram.rodada(0);
  await voltou.telegram.rodada(0);
  assert.deepEqual(voltou.entregues, ["primeira", "segunda"]);
});

test("respostas simultâneas não são duplicadas", async () => {
  const { telegram, entregues } = comInternet({ falhas: 0 });
  await Promise.all(["a", "b", "c"].map((texto) => telegram.enviar(5, texto)));
  assert.deepEqual(entregues, ["a", "b", "c"]);
});

test("uma resposta recusada não trava as seguintes", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  respostasDaApi.sendMessage = [{ ok: false, error_code: 400, description: "Bad Request" }];
  const telegram = criar([5]);
  await telegram.enviar(5, "recusada");
  await telegram.enviar(5, "boa");
  assert.deepEqual(respostas(), ["recusada", "boa"]);
  assert.equal(acervo.proximoEnvio(), undefined);
  assert.equal(log.mock.callCount(), 1);
});

test("fotos e imagens enviadas como arquivo vão para a análise", async () => {
  const telegram = criar([5]);
  await telegram.tratar(de(5, { caption: "#1", photo: [{ file_id: "p", file_size: 10 }, { file_id: "g", file_size: 99 }] }));
  await telegram.tratar(de(5, { document: { file_id: "d", mime_type: "image/png" } }));
  assert.deepEqual(fotos, ["#1", ""]);
  assert.equal(videos.length, 0);
});

test("blocos para copiar viram <pre> sem formatação dentro", () => {
  assert.equal(paraHtml("```\n*a* <b>\n```"), "<pre>*a* &lt;b&gt;</pre>");
  assert.equal(paraHtml("*oi* ``` solto"), "<b>oi</b> ``` solto");
});
