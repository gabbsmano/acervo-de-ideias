// Regras do site: login, leitura do acervo, pedidos de mudança e sincronia com o bot.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const SENHA_MINIMA = 12;
export const SEGREDO_MINIMO = 32;
const DIAS_DE_SESSAO = 30;
const TENTATIVAS = 10;
const JANELA_SEGUNDOS = 15 * 60;
const MAXIMO_DE_PEDIDOS = 100;
const STATUS = ["", "quero", "fazendo", "feito"];

const K = {
  itens: "acervo:itens",
  capas: "acervo:capas",
  ideias: "acervo:ideias",
  acoes: "acervo:acoes",
  avisos: "acervo:avisos",
  visto: "acervo:visto",
  geracao: "acervo:geracao",
};

const json = (corpo, status = 200, cabecalhos = {}) =>
  Response.json(corpo, { status, headers: { "cache-control": "no-store", ...cabecalhos } });
const erro = (status, mensagem) => json({ erro: mensagem }, status);

const sha = (t) => createHash("sha256").update(String(t)).digest();
const iguais = (a, b) => timingSafeEqual(sha(a), sha(b));

/** Transforma o retorno de HGETALL em pares. */
function pares(lista) {
  const saida = [];
  for (let i = 0; i < lista.length; i += 2) saida.push([lista[i], lista[i + 1]]);
  return saida;
}
const valores = (lista) => pares(lista).map(([, v]) => JSON.parse(v));

const idValido = (id) => Number.isSafeInteger(id) && id > 0;

function mesmaOrigem(request) {
  const origem = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try {
    return Boolean(origem) && new URL(origem).host === host;
  } catch {
    return false;
  }
}

async function corpoJson(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return undefined;
  try {
    const corpo = await request.json();
    return corpo && typeof corpo === "object" ? corpo : undefined;
  } catch {
    return undefined;
  }
}

export function criarSite({ armazem, senha, segredo, agora = Date.now }) {
  const chaveDaSessao = sha(`sessao:${senha}:${segredo}`);
  const assinar = (validade) => createHmac("sha256", chaveDaSessao).update(String(validade)).digest("hex");

  function logado(request) {
    const valor = request.headers.get("cookie")?.match(/(?:^|;\s*)sessao=(\d+)\.([0-9a-f]{64})/);
    return Boolean(valor) && Number(valor[1]) > agora() && iguais(valor[2], assinar(valor[1]));
  }

  const cookie = (valor, idade) =>
    `sessao=${valor}; Path=/; Max-Age=${idade}; HttpOnly; Secure; SameSite=Strict`;

  async function entrar(request) {
    const corpo = await corpoJson(request);
    if (!corpo) return erro(400, "pedido inválido");
    const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "?";
    const chave = `acervo:tentativas:${ip.trim()}`;
    const [tentativas] = await armazem.executar([["INCR", chave]]);
    if (tentativas === 1) await armazem.executar([["EXPIRE", chave, JANELA_SEGUNDOS]]);
    if (tentativas > TENTATIVAS) return erro(429, "Muitas tentativas. Aguarde 15 minutos.");
    if (typeof corpo.senha !== "string" || !iguais(corpo.senha, senha)) return erro(401, "Senha incorreta.");
    await armazem.executar([["DEL", chave]]);
    const validade = agora() + DIAS_DE_SESSAO * 86_400_000;
    return json({ ok: true }, 200, {
      "set-cookie": cookie(`${validade}.${assinar(validade)}`, DIAS_DE_SESSAO * 86_400),
    });
  }

  async function dados() {
    const [itens, ideias, acoes, avisos, visto] = await armazem.executar([
      ["HGETALL", K.itens],
      ["HGETALL", K.ideias],
      ["HGETALL", K.acoes],
      ["GET", K.avisos],
      ["GET", K.visto],
    ]);
    return json({
      itens: valores(itens).sort((a, b) => b.id - a.id),
      ideias: Object.fromEntries(pares(ideias).map(([pasta, v]) => [pasta, JSON.parse(v)])),
      acoes: valores(acoes),
      avisos: avisos ? JSON.parse(avisos) : [],
      vistoEm: visto ? Number(visto) : null,
      agora: agora(),
    });
  }

  async function capa(request) {
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!idValido(id)) return erro(400, "pedido inválido");
    const [jpeg] = await armazem.executar([["HGET", K.capas, id]]);
    if (!jpeg) return erro(404, "sem capa");
    // O endereço inclui a versão da imagem, então o navegador pode guardá-la.
    return new Response(Buffer.from(jpeg, "base64"), {
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" },
    });
  }

  async function pedir(request) {
    const corpo = await corpoJson(request);
    const { tipo, item } = corpo ?? {};
    const pasta = typeof corpo?.pasta === "string" ? corpo.pasta.trim() : "";
    const usaItem = tipo === "mover" || tipo === "apagar" || tipo === "prompt" || tipo === "status";
    const usaPasta = tipo === "mover" || tipo === "ideias";
    if (!usaItem && !usaPasta) return erro(400, "pedido inválido");
    if (usaItem && !idValido(item)) return erro(400, "item inválido");
    if (tipo === "status" && !STATUS.includes(corpo.status)) return erro(400, "status inválido");
    if (usaPasta && (!pasta || pasta.length > 40)) return erro(400, "o nome da pasta deve ter de 1 a 40 letras");
    if (usaItem) {
      const [existe] = await armazem.executar([["HGET", K.itens, item]]);
      if (!existe) return erro(404, "item não encontrado");
    }

    const [lista] = await armazem.executar([["HGETALL", K.acoes]]);
    const pendentes = valores(lista);
    if (tipo === "ideias" && pendentes.some((a) => a.tipo === "ideias" && a.pasta === pasta)) {
      return json({ ok: true });
    }
    if (tipo === "prompt" && pendentes.some((a) => a.tipo === "prompt" && a.item === item)) {
      return json({ ok: true });
    }
    // Um novo pedido sobre o mesmo item substitui o anterior do mesmo grupo (lugar ou status).
    const grupo = [["mover", "apagar"], ["status"]].find((g) => g.includes(tipo)) ?? [];
    const substituidos = pendentes.filter((a) => a.item === item && grupo.includes(a.tipo)).map((a) => a.id);
    if (pendentes.length - substituidos.length >= MAXIMO_DE_PEDIDOS) return erro(429, "há pedidos demais esperando");
    const acao = {
      id: randomUUID(),
      tipo,
      ...(usaItem ? { item } : {}),
      ...(usaPasta ? { pasta } : {}),
      ...(tipo === "status" ? { status: corpo.status } : {}),
      criadaEm: agora(),
    };
    await armazem.executar([
      ...(substituidos.length ? [["HDEL", K.acoes, ...substituidos]] : []),
      ["HSET", K.acoes, acao.id, JSON.stringify(acao)],
    ]);
    return json({ ok: true });
  }

  async function sincronizar(request) {
    const enviado = request.headers.get("authorization") ?? "";
    if (!iguais(enviado, `Bearer ${segredo}`)) return erro(401, "não autorizado");
    const corpo = await corpoJson(request);
    const { todos, removidos = [], entradas = [], ideias, resultados = [] } = corpo ?? {};
    if (
      !corpo ||
      ![removidos, entradas, resultados].every(Array.isArray) ||
      (todos !== undefined && !Array.isArray(todos)) ||
      !entradas.every((e) => idValido(e?.item?.id)) ||
      !removidos.every(idValido)
    ) {
      return erro(400, "pedido inválido");
    }

    const comandos = [];
    const apagar = new Set(removidos.map(String));
    if (todos) {
      const manter = new Set(todos.map(String));
      const [atuais] = await armazem.executar([["HKEYS", K.itens]]);
      for (const id of atuais) if (!manter.has(String(id))) apagar.add(String(id));
    }
    if (apagar.size) comandos.push(["HDEL", K.itens, ...apagar], ["HDEL", K.capas, ...apagar]);
    for (const { item, jpeg } of entradas) {
      comandos.push(["HSET", K.itens, item.id, JSON.stringify(item)]);
      if (typeof jpeg === "string") comandos.push(["HSET", K.capas, item.id, jpeg]);
      else if (!item.capa) comandos.push(["HDEL", K.capas, item.id]);
    }
    if (ideias && typeof ideias === "object") {
      comandos.push(["DEL", K.ideias]);
      for (const [pasta, rodadas] of Object.entries(ideias)) {
        comandos.push(["HSET", K.ideias, pasta, JSON.stringify(rodadas)]);
      }
    }
    if (resultados.length) {
      comandos.push(["HDEL", K.acoes, ...resultados.map((r) => String(r.id))]);
      const falhas = resultados.filter((r) => r.erro).map((r) => ({ id: String(r.id), erro: String(r.erro) }));
      if (falhas.length) {
        const [antigos] = await armazem.executar([["GET", K.avisos]]);
        const avisos = [...falhas, ...(antigos ? JSON.parse(antigos) : [])].slice(0, 5);
        comandos.push(["SET", K.avisos, JSON.stringify(avisos)]);
      }
    }
    comandos.push(
      ["SET", K.visto, agora()],
      ["SET", K.geracao, randomUUID(), "NX"],
      ["GET", K.geracao],
      ["HGETALL", K.acoes],
    );
    const saida = await armazem.executar(comandos);
    return json({
      geracao: saida.at(-2),
      acoes: valores(saida.at(-1)).sort((a, b) => a.criadaEm - b.criadaEm),
    });
  }

  const rotas = {
    entrar: { metodo: "POST", publica: true, tratar: entrar },
    sair: {
      metodo: "POST",
      publica: true,
      tratar: async () => json({ ok: true }, 200, { "set-cookie": cookie("", 0) }),
    },
    dados: { metodo: "GET", tratar: dados },
    capa: { metodo: "GET", tratar: capa },
    acoes: { metodo: "POST", tratar: pedir },
    // Usada pelo bot, que se identifica com o segredo em vez do cookie.
    sincronizar: { metodo: "POST", publica: true, doBot: true, tratar: sincronizar },
  };

  return async function atender(nome, request) {
    const rota = rotas[nome];
    if (!rota) return erro(404, "não encontrado");
    if (request.method !== rota.metodo) return erro(405, "método não permitido");
    if (rota.metodo === "POST" && !rota.doBot && !mesmaOrigem(request)) return erro(403, "origem não permitida");
    if (!rota.publica && !logado(request)) return erro(401, "entre com a senha");
    try {
      return await rota.tratar(request);
    } catch (falha) {
      console.error(`Falha em ${nome}:`, falha.message);
      return erro(500, "erro no servidor");
    }
  };
}
