// Lê a página de um produto. Lojas costumam bloquear leitura automática: nesse caso
// o bot avisa e pede um print. Não há tentativa de contornar bloqueios ou verificações.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { type Link, type Loja, plataformaDoHost } from "./links.ts";
import { comPastaTemporaria, lerImagem, type Material, materialVazio } from "./video.ts";

const NAVEGADOR =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const MAXIMO_DA_PAGINA = 3_000_000;
const MAXIMO_DA_IMAGEM = 5_000_000;
const SERVIDORES_DE_IMAGEM = [
  "susercontent.com",
  "shopee.com.br",
  "mlstatic.com",
  "media-amazon.com",
  "ssl-images-amazon.com",
  "alicdn.com",
  "aliexpress-media.com",
];

export const BLOQUEIO = "a loja não deixou ler a página automaticamente";

export interface Produto {
  nome?: string;
  descricao?: string;
  preco?: string;
  marca?: string;
  imagem?: string;
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decodificar = (t: string) =>
  t.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (tudo, nome: string) => {
    if (nome[0] !== "#") return ENTIDADES[nome.toLowerCase()] ?? tudo;
    const codigo = nome[1]?.toLowerCase() === "x" ? parseInt(nome.slice(2), 16) : Number(nome.slice(1));
    return codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : tudo;
  });

const texto = (v: unknown) => (typeof v === "string" && v.trim() ? decodificar(v).replace(/\s+/g, " ").trim() : undefined);

function metas(html: string): Map<string, string> {
  const saida = new Map<string, string>();
  for (const [marca] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const atributo = (nome: string) =>
      marca.match(new RegExp(`\\b${nome}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))?.slice(1).find((v) => v !== undefined);
    const chave = (atributo("property") ?? atributo("name") ?? atributo("itemprop"))?.toLowerCase();
    const valor = atributo("content");
    if (chave && valor && !saida.has(chave)) saida.set(chave, valor);
  }
  return saida;
}

function produtoDoJsonLd(html: string): Record<string, any> | undefined {
  for (const [, corpo] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const fila: any[] = [JSON.parse(corpo!)];
      for (let i = 0; i < fila.length && i < 200; i++) {
        const no = fila[i];
        if (Array.isArray(no)) fila.push(...no);
        else if (no && typeof no === "object") {
          if ([no["@type"]].flat().includes("Product")) return no;
          if (no["@graph"]) fila.push(no["@graph"]);
        }
      }
    } catch {
      // Um bloco malformado não impede a leitura dos demais.
    }
  }
  return undefined;
}

/** Nomes que são a vitrine da loja, e não um produto. */
const GENERICO = /^(shopee( brasil)?\b|amazon\.com(\.br)?\b|mercado ?li(v|b)re\s*($|[|\-–])|aliexpress\b|robot check|captcha|verifica|acesso negado|access denied|login|entrar)/i;

const SLOGAN = /^smarter shopping|aliexpress\.com$/i;

/** A Amazon não publica metadados de produto: o nome, os destaques e a foto estão no corpo da página. */
function daPaginaDaAmazon(html: string): Produto {
  const semMarcas = (t: string | undefined) => texto(t?.replace(/<[^>]*>/g, " "));
  const nome = semMarcas(html.match(/id="productTitle"[^>]*>([^<]*)</)?.[1]);
  if (!nome) return {};
  const inicio = html.indexOf('id="feature-bullets"');
  const lista = inicio < 0 ? "" : (html.slice(inicio, inicio + 20_000).split("</ul>")[0] ?? "");
  const destaques = [...lista.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([, li]) => semMarcas(li)).filter(Boolean);
  return {
    nome,
    descricao: destaques.join("\n") || undefined,
    imagem: html.match(/data-old-hires="(https:[^"]+)"/)?.[1] ?? html.match(/"hiRes":"(https:[^"]+)"/)?.[1],
  };
}

/** Quando a loja bloqueia a página, o próprio endereço costuma trazer o nome do produto. */
export function nomeNoLink(endereco: string): string | undefined {
  try {
    const url = new URL(endereco);
    const loja = plataformaDoHost(url.hostname);
    const caminho = decodeURIComponent(url.pathname);
    const trecho =
      loja === "shopee"
        ? caminho.match(/\/([^/]+)-i\.\d+\.\d+/)?.[1]
        : loja === "mercadolivre"
          ? (caminho.match(/\/MLB-?\d+-([^/]+?)-?_JM/i)?.[1] ?? caminho.match(/\/([^/]+)\/(?:p|up)\/MLBU?\d+/i)?.[1])
          : undefined;
    const nome = trecho?.replace(/-+/g, " ").replace(/\s+/g, " ").trim();
    return nome && /\p{L}{2,}.*\s.*\p{L}{2,}/u.test(nome) ? nome.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

export function extrairProduto(html: string): Produto {
  if (html.includes('id="productTitle"')) {
    const amazon = daPaginaDaAmazon(html);
    if (amazon.nome) return amazon;
  }
  const m = metas(html);
  const json = produtoDoJsonLd(html);
  const oferta = [json?.offers].flat()[0];
  const valor = oferta?.price ?? oferta?.lowPrice ?? m.get("product:price:amount") ?? m.get("og:price:amount") ?? m.get("price");
  const moeda = oferta?.priceCurrency ?? m.get("product:price:currency") ?? m.get("og:price:currency") ?? m.get("pricecurrency");
  const nome = [json?.name, m.get("og:title"), m.get("twitter:title"), html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]]
    .map(texto)
    // Tira o nome do vendedor e da loja que algumas páginas grudam no fim.
    .map((n) => n?.replace(/(\s+-\s+[^-]*\bStore)?\s+-\s+AliExpress(\s+\d+)?$/i, "").replace(/\s*:\s*Amazon\.com(\.br)?\s*:.*$/i, ""))
    .find((n) => n && !GENERICO.test(n));
  if (!nome) return {};
  const imagem = [json?.image].flat()[0];
  return {
    nome,
    descricao: [json?.description, m.get("og:description"), m.get("description")]
      .map(texto)
      .find((d) => d && !SLOGAN.test(d) && !d.startsWith(nome)),
    preco: valor !== undefined && valor !== "" ? `${moeda ?? ""} ${valor}`.trim() : undefined,
    marca: texto(typeof json?.brand === "string" ? json.brand : json?.brand?.name),
    imagem: texto(typeof imagem === "string" ? imagem : imagem?.url) ?? texto(m.get("og:image")),
  };
}

async function lerAte(resposta: Response, maximo: number): Promise<Buffer> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const parte of resposta.body ?? []) {
    partes.push(Buffer.from(parte));
    total += parte.length;
    if (total >= maximo) break;
  }
  return Buffer.concat(partes).subarray(0, maximo);
}

/** Segue os redirecionamentos (links curtos) sem nunca sair da mesma loja. */
export async function baixarPagina(link: Link, buscar: typeof fetch = fetch): Promise<string | undefined> {
  let atual = new URL(link.url);
  for (let salto = 0; salto < 6; salto++) {
    const resposta = await buscar(atual.toString(), {
      redirect: "manual",
      headers: { "user-agent": NAVEGADOR, "accept-language": "pt-BR,pt;q=0.9", accept: "text/html" },
      signal: AbortSignal.timeout(20_000),
    });
    const destino = resposta.headers.get("location");
    if (resposta.status >= 300 && resposta.status < 400 && destino) {
      atual = new URL(destino, atual);
      if (atual.protocol === "http:") atual.protocol = "https:";
      if (atual.protocol !== "https:" || atual.username || atual.port) return undefined;
      if (plataformaDoHost(atual.hostname) !== link.plataforma) return undefined;
      if (/captcha|\/verify|\/login|punish|signin/i.test(atual.pathname)) return undefined;
      continue;
    }
    if (!resposta.ok) return undefined;
    return (await lerAte(resposta, MAXIMO_DA_PAGINA)).toString("utf8");
  }
  return undefined;
}

export function imagemPermitida(endereco: string): URL | undefined {
  try {
    const url = new URL(endereco.startsWith("//") ? `https:${endereco}` : endereco);
    if (url.protocol === "http:") url.protocol = "https:";
    const host = url.hostname.toLowerCase();
    const ok = SERVIDORES_DE_IMAGEM.some((d) => host === d || host.endsWith(`.${d}`));
    return ok && url.protocol === "https:" && !url.username && !url.port ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Nunca lança erro por falha da loja: devolve o que conseguiu, com avisos. */
export async function lerProduto(link: Link & { plataforma: Loja }, buscar: typeof fetch = fetch): Promise<Material> {
  const material = materialVazio();
  let produto: Produto = {};
  // Último endereço visitado: um link curto revela o nome do produto ao ser seguido.
  let endereco = link.url;
  const acompanhar: typeof fetch = (url, init) => {
    endereco = String(url);
    return buscar(url, init);
  };
  try {
    const html = await baixarPagina(link, acompanhar);
    if (html) produto = extrairProduto(html);
  } catch (erro) {
    console.warn("Loja:", (erro as Error).message.slice(0, 200));
  }
  if (!produto.nome) {
    material.tituloOriginal = nomeNoLink(endereco) ?? nomeNoLink(link.url);
    material.avisos.push(BLOQUEIO);
    return material;
  }
  material.tituloOriginal = produto.nome;
  material.autor = produto.marca;
  const detalhes = [produto.preco && `Preço visto na página: ${produto.preco}`, produto.descricao].filter(Boolean);
  material.legenda = detalhes.join("\n") || undefined;
  if (!produto.preco) material.avisos.push("não encontrei o preço na página");

  const url = produto.imagem ? imagemPermitida(produto.imagem) : undefined;
  if (url) {
    try {
      const resposta = await buscar(url.toString(), { redirect: "error", signal: AbortSignal.timeout(20_000) });
      if (resposta.ok) {
        const dados = await lerAte(resposta, MAXIMO_DA_IMAGEM);
        await comPastaTemporaria(async (pasta) => {
          const arquivo = path.join(pasta, "produto");
          await writeFile(arquivo, dados);
          await lerImagem(arquivo, material, pasta);
        });
      }
    } catch {
      // Sem imagem, a análise segue com o texto.
    }
  }
  return material;
}
