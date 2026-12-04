// Todo texto vindo dos vídeos entra na página como texto, nunca como HTML.
const $ = (id) => document.getElementById(id);
const NOVA_PASTA = "\u0000nova";
const SEM_CONTATO_MS = 3 * 60_000;
const PLATAFORMAS = {
  youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", facebook: "Facebook", telegram: "Telegram",
  shopee: "Shopee", mercadolivre: "Mercado Livre", amazon: "Amazon", aliexpress: "AliExpress",
  foto: "Imagem", ideia: "Ideia",
};
const LOJAS = ["shopee", "mercadolivre", "amazon", "aliexpress"];
const TIPOS = { video: "Vídeos", produto: "Produtos", ideia: "Ideias", imagem: "Imagens" };
const tipoDe = (p) => (LOJAS.includes(p) ? "produto" : p === "ideia" ? "ideia" : p === "foto" ? "imagem" : "video");
const nomeDaPlataforma = (p) => PLATAFORMAS[p] ?? p;
const STATUS = { quero: "💭 Quero fazer", fazendo: "🚧 Fazendo", feito: "✅ Feito" };

let dados;
let fichaDesenhada = "";
let conteudoDesenhado = "";

function el(marca, atributos = {}, ...filhos) {
  const no = document.createElement(marca);
  for (const [nome, valor] of Object.entries(atributos)) {
    if (valor === undefined || valor === false) continue;
    if (nome.startsWith("on")) no.addEventListener(nome.slice(2), valor);
    else if (nome === "classe") no.className = valor;
    else no.setAttribute(nome, valor === true ? "" : valor);
  }
  no.append(...validos(filhos));
  return no;
}

// Os métodos do navegador escreveriam "false" na tela; aqui o que está ausente é ignorado.
const validos = (filhos) => filhos.flat().filter((f) => f !== undefined && f !== null && f !== false);
const preencher = (no, ...filhos) => no.replaceChildren(...validos(filhos));

const semAcento = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// O que está aberto fica no endereço, para o botão "voltar" funcionar.
const lugar = () => new URLSearchParams(location.hash.slice(1));
function irPara(mudancas) {
  const p = lugar();
  for (const [k, v] of Object.entries(mudancas)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  location.hash = p.toString();
}

async function api(rota, corpo) {
  const resposta = await fetch(`/api/${rota}`, {
    method: corpo ? "POST" : "GET",
    headers: corpo ? { "content-type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const retorno = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    if (resposta.status === 401 && rota !== "entrar") mostrarEntrada();
    throw new Error(retorno.erro ?? `erro ${resposta.status}`);
  }
  return retorno;
}

function mostrarEntrada() {
  dados = undefined;
  conteudoDesenhado = "";
  $("ficha").close();
  $("acervo").hidden = true;
  $("entrada").hidden = false;
}

async function carregar() {
  try {
    dados = await api("dados");
  } catch (erro) {
    if (dados) $("estado").textContent = `Sem conexão com o site: ${erro.message}`;
    else mostrarEntrada();
    return;
  }
  $("entrada").hidden = true;
  $("acervo").hidden = false;
  // Sem novidades, nada é recriado: o foco e a rolagem ficam onde estão.
  const conteudo = JSON.stringify([dados.itens, dados.ideias, dados.acoes, dados.avisos]);
  if (conteudo === conteudoDesenhado) return desenharEstado();
  conteudoDesenhado = conteudo;
  desenhar();
}

async function pedir(corpo) {
  try {
    await api("acoes", corpo);
    await carregar();
  } catch (erro) {
    alert(erro.message);
  }
}

const nomesDasPastas = () =>
  [...new Set(dados.itens.map((i) => i.pasta))].sort((a, b) => a.localeCompare(b, "pt-BR"));
const pedidoDoVideo = (id) => dados.acoes.find((a) => a.item === id && (a.tipo === "mover" || a.tipo === "apagar"));
const statusNaFila = (id) => dados.acoes.find((a) => a.item === id && a.tipo === "status");
// O pedido ainda na fila já aparece como escolhido.
const statusDe = (i) => statusNaFila(i.id)?.status ?? i.status ?? "";
const promptNaFila = (id) => dados.acoes.some((a) => a.item === id && a.tipo === "prompt");

function desenharEstado() {
  const { vistoEm, agora, acoes } = dados;
  const ligado = vistoEm && agora - vistoEm < SEM_CONTATO_MS;
  const quando = vistoEm
    ? new Date(vistoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
    : "";
  const fila = acoes.length ? ` ${acoes.length} pedido(s) na fila.` : "";
  $("estado").textContent = ligado
    ? `Computador conectado.${fila}`
    : vistoEm
      ? `Computador desconectado desde ${quando}. Mudanças são aplicadas quando ele voltar.${fila}`
      : "Aguardando a primeira sincronização do bot.";
  $("estado").className = ligado ? "ligado" : "desligado";
}

function desenharPastas() {
  const atual = lugar().get("pasta");
  const botao = (nome, rotulo, total) =>
    el(
      "button",
      {
        type: "button",
        classe: "pasta",
        "aria-pressed": String(atual === nome),
        onclick: () => irPara({ pasta: nome }),
      },
      rotulo,
      el("span", {}, String(total)),
    );
  $("pastas").replaceChildren(
    botao(null, "Todas", dados.itens.length),
    ...nomesDasPastas().map((p) => botao(p, p, dados.itens.filter((i) => i.pasta === p).length)),
  );
}

function desenharTipos() {
  const atual = lugar().get("tipo");
  const presentes = Object.keys(TIPOS).filter((t) => dados.itens.some((i) => tipoDe(i.plataforma) === t));
  const botao = (valor, rotulo, total) =>
    el(
      "button",
      { type: "button", classe: "pasta", "aria-pressed": String(atual === valor), onclick: () => irPara({ tipo: valor }) },
      rotulo,
      el("span", {}, String(total)),
    );
  preencher(
    $("tipos"),
    presentes.length > 1
      ? [
          botao(null, "Tudo", dados.itens.length),
          ...presentes.map((t) => botao(t, TIPOS[t], dados.itens.filter((i) => tipoDe(i.plataforma) === t).length)),
        ]
      : [],
  );
}

function desenharStatus() {
  const atual = lugar().get("status");
  const presentes = Object.keys(STATUS).filter((s) => dados.itens.some((i) => statusDe(i) === s));
  const botao = (valor, rotulo, total) =>
    el(
      "button",
      { type: "button", classe: "pasta", "aria-pressed": String(atual === valor), onclick: () => irPara({ status: valor }) },
      rotulo,
      total ? el("span", {}, String(total)) : false,
    );
  preencher(
    $("status"),
    presentes.length || atual
      ? [
          botao(null, "Qualquer andamento"),
          ...presentes.map((s) => botao(s, STATUS[s], dados.itens.filter((i) => statusDe(i) === s).length)),
        ]
      : [],
  );
}

function desenharAvisos() {
  $("avisos").replaceChildren(
    ...(dados.avisos.length
      ? [
          el(
            "details",
            {},
            el("summary", {}, `${dados.avisos.length} pedido(s) recente(s) não deram certo`),
            el("ul", {}, dados.avisos.map((a) => el("li", {}, a.erro))),
          ),
        ]
      : []),
  );
}

function desenharIdeias() {
  const pasta = lugar().get("pasta");
  const area = $("ideias-da-pasta");
  if (!pasta || !dados.itens.some((i) => i.pasta === pasta)) {
    area.replaceChildren();
    return;
  }
  const aberta = area.querySelector("details")?.open;
  const rodadas = dados.ideias[pasta] ?? [];
  const naFila = dados.acoes.some((a) => a.tipo === "ideias" && a.pasta === pasta);
  const podePedir = dados.itens.some((i) => i.pasta === pasta && i.situacao === "pronto");

  const rodada = (r) =>
    el(
      "article",
      { classe: "rodada" },
      el("p", { classe: "data" }, new Date(r.criadaEm).toLocaleDateString("pt-BR")),
      el("p", {}, r.visao_geral),
      el(
        "ul",
        {},
        r.ideias.map((x) =>
          el(
            "li",
            {},
            el("strong", {}, x.titulo),
            ` ${x.como_fazer} `,
            x.baseada_em
              .filter((id) => dados.itens.some((i) => i.id === id))
              .map((id) =>
                el("button", { type: "button", classe: "ref", onclick: () => irPara({ video: id }) }, `#${id}`),
              ),
          ),
        ),
      ),
      el("p", {}, el("strong", {}, "Próximo passo: "), r.proximo_passo),
    );

  preencher(
    area,
    el(
      "div",
      { classe: "cabecalho" },
      el("h2", {}, `Ideias para ${pasta}`),
      el(
        "button",
        {
          type: "button",
          classe: "principal",
          disabled: naFila || !podePedir,
          onclick: () => pedir({ tipo: "ideias", pasta }),
        },
        naFila ? "Pedido na fila" : "Pedir novas ideias",
      ),
    ),
    rodadas.length ? rodada(rodadas[0]) : el("p", { classe: "vazio" }, "Ainda não há ideias desta pasta."),
    rodadas.length > 1
      ? el("details", { open: aberta }, el("summary", {}, "Rodadas anteriores"), rodadas.slice(1).map(rodada))
      : false,
  );
}

const ICONES = { video: "▶️", produto: "🛒", ideia: "💡", imagem: "🖼️" };

function capaDe(i) {
  if (i.capa) return el("img", { src: `/api/capa?id=${i.id}&v=${encodeURIComponent(i.capa)}`, alt: "", loading: "lazy" });
  const tipo = tipoDe(i.plataforma);
  // Uma ideia escrita não tem foto: a própria anotação vira a capa.
  return el(
    "span",
    { classe: `sem-capa ${i.plataforma}` },
    el("span", { classe: "icone", "aria-hidden": "true" }, ICONES[tipo]),
    el("span", { classe: "trecho" }, tipo === "ideia" && i.nota ? i.nota : nomeDaPlataforma(i.plataforma)),
  );
}

// O que está esperando o computador aparece antes do andamento marcado.
function selo(i) {
  const pedido = pedidoDoVideo(i.id);
  if (pedido?.tipo === "apagar") return "Será apagado";
  if (pedido?.tipo === "mover") return `Vai para ${pedido.pasta}`;
  if (i.situacao === "processando") return "Analisando";
  if (i.situacao === "pendente") return "Sem análise";
  if (promptNaFila(i.id)) return "Prompt na fila";
  return "";
}

const tituloDe = (i) => i.titulo || i.url || i.nota || `Item ${i.id}`;

function cartaoDe(i) {
  const espera = selo(i);
  const status = statusDe(i);
  return el(
    "button",
    { type: "button", classe: "cartao", onclick: () => irPara({ video: i.id }) },
    el(
      "span",
      { classe: "moldura" },
      capaDe(i),
      el("span", { classe: "selo origem" }, nomeDaPlataforma(i.plataforma)),
      espera
        ? el("span", { classe: "selo situacao" }, espera)
        : STATUS[status]
          ? el("span", { classe: `selo situacao ${status}` }, STATUS[status])
          : false,
    ),
    el("span", { classe: "texto" }, el("strong", {}, tituloDe(i)), el("small", {}, `📁 ${i.pasta}`)),
  );
}

function desenharGrade() {
  const pasta = lugar().get("pasta");
  const tipo = lugar().get("tipo");
  const status = lugar().get("status");
  const termos = semAcento($("busca").value).split(/\s+/).filter(Boolean);
  const visiveis = dados.itens.filter((i) => {
    if (pasta && i.pasta !== pasta) return false;
    if (tipo && tipoDe(i.plataforma) !== tipo) return false;
    if (status && statusDe(i) !== status) return false;
    const texto = semAcento(
      [i.titulo, i.resumo, i.pasta, i.nota, ...i.tags, ...i.pontos, ...i.ideias.map((x) => x.titulo)].join(" "),
    );
    return termos.every((t) => texto.includes(t));
  });

  $("onde").textContent = pasta ?? TIPOS[tipo] ?? STATUS[status] ?? "Tudo que você guardou";
  $("quantos").textContent = `${visiveis.length} ${visiveis.length === 1 ? "item" : "itens"}`;
  $("grade").replaceChildren(
    ...(visiveis.length
      ? visiveis.map(cartaoDe)
      : [
          el(
            "p",
            { classe: "vazio" },
            dados.itens.length ? "Nada encontrado." : "O acervo está vazio. Mande um link ou uma ideia ao bot no Telegram.",
          ),
        ]),
  );
}

function blocoDePrompts(i) {
  if (i.situacao !== "pronto") return false;
  const naFila = promptNaFila(i.id);
  const um = (p) => {
    const copiar = el("button", { type: "button" }, "Copiar");
    copiar.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(p.prompt);
        copiar.textContent = "Copiado";
      } catch {
        copiar.textContent = "Selecione o texto e copie";
      }
    });
    return el(
      "article",
      { classe: "prompt" },
      el("div", { classe: "cabecalho" }, el("strong", {}, p.titulo), copiar),
      el("pre", {}, p.prompt),
      p.perguntas.length
        ? el("p", { classe: "data" }, `Para melhorar, responda no Telegram: prompt ${i.id} e suas respostas. ${p.perguntas.join(" ")}`)
        : false,
    );
  };
  const salvos = i.prompts ?? [];
  return el(
    "section",
    { classe: "prompts" },
    el("h3", {}, "Tirar do papel"),
    el(
      "button",
      { type: "button", classe: "principal", disabled: naFila, onclick: () => pedir({ tipo: "prompt", item: i.id }) },
      naFila ? "Prompt na fila" : salvos.length ? "Escrever outro prompt" : "Criar prompt",
    ),
    salvos.length ? um(salvos[0]) : false,
    salvos.length > 1 ? el("details", {}, el("summary", {}, "Versões anteriores"), salvos.slice(1).map(um)) : false,
  );
}

function andamento(i) {
  const atual = statusDe(i);
  return el(
    "section",
    { classe: "andamento-do-item" },
    el("h3", {}, "Andamento"),
    el(
      "div",
      { classe: "linha" },
      Object.entries(STATUS).map(([valor, rotulo]) =>
        el(
          "button",
          {
            type: "button",
            classe: "pasta",
            "aria-pressed": String(atual === valor),
            // Tocar no que já está marcado tira a marcação.
            onclick: () => pedir({ tipo: "status", item: i.id, status: atual === valor ? "" : valor }),
          },
          rotulo,
        ),
      ),
    ),
    statusNaFila(i.id) ? el("p", { classe: "aviso" }, "Mudança aguardando o computador.") : false,
  );
}

function controles(i) {
  const pedido = pedidoDoVideo(i.id);
  const outras = nomesDasPastas().filter((p) => p !== i.pasta);
  const nova = el("input", { type: "text", maxlength: 40, placeholder: "Nome da nova pasta", "aria-label": "Nome da nova pasta" });
  const lista = el(
    "select",
    { "aria-label": "Mover para a pasta", onchange: () => (nova.hidden = lista.value !== NOVA_PASTA) },
    outras.map((p) => el("option", { value: p }, p)),
    el("option", { value: NOVA_PASTA }, "Nova pasta…"),
  );
  nova.hidden = outras.length > 0;

  const apagar = el(
    "button",
    {
      type: "button",
      classe: "perigo",
      onclick: () => {
        // Dois toques: o primeiro só pede confirmação.
        if (apagar.dataset.confirmar) pedir({ tipo: "apagar", item: i.id });
        else {
          apagar.dataset.confirmar = "sim";
          apagar.textContent = "Toque de novo para apagar";
        }
      },
    },
    "Apagar",
  );

  return el(
    "div",
    { classe: "controles" },
    pedido ? el("p", { classe: "aviso" }, `${selo(i)}: aguardando o computador.`) : false,
    el(
      "div",
      { classe: "linha" },
      lista,
      nova,
      el(
        "button",
        {
          type: "button",
          onclick: () => {
            const destino = lista.value === NOVA_PASTA ? nova.value.trim() : lista.value;
            if (destino) pedir({ tipo: "mover", item: i.id, pasta: destino });
            else nova.focus();
          },
        },
        "Mover",
      ),
    ),
    apagar,
  );
}

function desenharFicha() {
  const ficha = $("ficha");
  const id = Number(lugar().get("video"));
  const i = dados.itens.find((x) => x.id === id);
  if (!i) {
    fichaDesenhada = "";
    delete ficha.dataset.item;
    ficha.close();
    return;
  }
  const rolagem = ficha.scrollTop;
  // Só redesenha quando algo mudou, para não desfazer o que está sendo escolhido.
  const marca = JSON.stringify([i, pedidoDoVideo(id), statusNaFila(id), promptNaFila(id), nomesDasPastas()]);
  if (marca !== fichaDesenhada) {
    fichaDesenhada = marca;
    const secao = (titulo, itens, classe) => (itens.length ? [el("h3", {}, titulo), el("ul", { classe }, itens)] : []);
    preencher(
      ficha,
      el(
        "div",
        { classe: "topo-da-ficha" },
        el("button", { type: "button", classe: "fechar", "aria-label": "Fechar", onclick: () => ficha.close() }, "✕"),
      ),
      el("div", { classe: "heroi" }, capaDe(i)),
      el(
        "div",
        { classe: "miolo" },
      el("p", { classe: "data" }, `#${i.id} · ${nomeDaPlataforma(i.plataforma)} · 📁 ${i.pasta} · salvo em ${new Date(i.criadoEm).toLocaleDateString("pt-BR")}`),
      el("h2", { id: "titulo-da-ficha" }, tituloDe(i)),
      /^https:\/\//.test(i.url ?? "")
        ? el(
            "a",
            { classe: "abrir", href: i.url, target: "_blank", rel: "noopener noreferrer" },
            tipoDe(i.plataforma) === "produto" ? "Abrir o produto" : "Abrir o link",
          )
        : false,
      i.resumo ? el("p", {}, i.resumo) : el("p", { classe: "vazio" }, "Este item ainda não foi analisado."),
      ...secao("Pontos principais", i.pontos.map((p) => el("li", {}, p))),
      ...secao(tipoDe(i.plataforma) === "ideia" ? "Primeiros passos" : "Como aproveitar", i.ideias.map((x) => el("li", {}, el("strong", {}, x.titulo), ` ${x.como_fazer}`)), "passos"),
      i.nota ? el("blockquote", {}, i.nota) : false,
      i.tags.length ? el("p", { classe: "tags" }, i.tags.map((t) => el("span", {}, t))) : false,
      i.base ? el("p", { classe: "data" }, `Analisado a partir de: ${i.base}`) : false,
      andamento(i),
      blocoDePrompts(i),
      controles(i),
      ),
    );
  }
  if (!ficha.open) ficha.showModal();
  // A rolagem só pode ser ajustada com a janela aberta: item novo começa no topo.
  ficha.scrollTop = ficha.dataset.item === String(id) ? rolagem : 0;
  ficha.dataset.item = String(id);
}

function desenhar() {
  const pasta = lugar().get("pasta");
  // A pasta aberta pode ter ficado vazia depois de uma mudança.
  if (pasta && dados.itens.length && !dados.itens.some((i) => i.pasta === pasta)) {
    irPara({ pasta: null });
  }
  desenharEstado();
  desenharTipos();
  desenharStatus();
  desenharPastas();
  desenharAvisos();
  desenharIdeias();
  desenharGrade();
  desenharFicha();
}

$("form-entrada").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  $("erro-entrada").textContent = "";
  try {
    await api("entrar", { senha: $("senha").value });
    $("senha").value = "";
    await carregar();
  } catch (erro) {
    $("erro-entrada").textContent = erro.message;
  }
});

$("sair").addEventListener("click", async () => {
  await api("sair", {}).catch(() => {});
  mostrarEntrada();
});

$("busca").addEventListener("input", () => dados && desenharGrade());
$("ficha").addEventListener("close", () => {
  fichaDesenhada = "";
  if (lugar().has("video")) irPara({ video: null });
});
addEventListener("hashchange", () => dados && desenhar());
document.addEventListener("visibilitychange", () => !document.hidden && dados && carregar());
setInterval(() => !document.hidden && dados && carregar(), 20_000);

await carregar();
