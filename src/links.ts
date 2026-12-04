export type Loja = "shopee" | "mercadolivre" | "amazon" | "aliexpress";
export type Plataforma = "youtube" | "instagram" | "tiktok" | "facebook" | Loja;

const LOJAS: readonly string[] = ["shopee", "mercadolivre", "amazon", "aliexpress"];
export const ehLoja = (plataforma: string): plataforma is Loja => LOJAS.includes(plataforma);

export interface Link {
  url: string;
  plataforma: Plataforma;
}

const DOMINIOS: Record<string, Plataforma> = {
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "instagram.com": "instagram",
  "tiktok.com": "tiktok",
  "facebook.com": "facebook",
  "fb.watch": "facebook",
  "shopee.com.br": "shopee",
  "shp.ee": "shopee",
  "mercadolivre.com.br": "mercadolivre",
  "mercadolivre.com": "mercadolivre",
  "meli.la": "mercadolivre",
  "amazon.com.br": "amazon",
  "amazon.com": "amazon",
  "amzn.to": "amazon",
  "a.co": "amazon",
  "aliexpress.com": "aliexpress",
};

/** A plataforma de um nome de servidor, se for uma das reconhecidas. */
export function plataformaDoHost(host: string): Plataforma | undefined {
  const nome = host.toLowerCase();
  const dominio = Object.keys(DOMINIOS).find((d) => nome === d || nome.endsWith(`.${d}`));
  return dominio ? DOMINIOS[dominio] : undefined;
}

const RASTREADORES = /^(utm_.*|igsh|igshid|jplx|img_index|si|feature|fbclid|mibextid|rdid|share_url|_r|_t|is_from_webapp|sender_device|pp)$/i;

const PADRAO_URL = /(?:https?:\/\/|(?<![\w@./-])(?=(?:www\.|m\.|vm\.|vt\.|s\.|pt\.|a\.|produto\.|br\.)?(?:youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|shopee\.com\.br|shp\.ee|mercadolivre\.com(?:\.br)?|meli\.la|amazon\.com(?:\.br)?|amzn\.to|a\.co|aliexpress\.com)\/))[^\s<>"']+/gi;

/**
 * Aceita somente as plataformas de vídeo e as lojas conhecidas. É também a barreira
 * de segurança: nenhum outro endereço é acessado a partir de um link recebido.
 */
export function normalizarLink(texto: string): Link | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(texto) ? texto : `https://${texto}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;

  const host = url.hostname.toLowerCase();
  const dominio = Object.keys(DOMINIOS).find((d) => host === d || host.endsWith(`.${d}`));
  if (!dominio) return null;
  const plataforma = DOMINIOS[dominio]!;
  if (url.pathname === "/") return null;
  // Redirecionadores levariam o download para qualquer site.
  if (/^\/(l\.php|redirect|link\/v2)/i.test(url.pathname) || /^(l|lm)\./.test(host)) return null;

  url.protocol = "https:";
  url.hash = "";

  if (plataforma === "youtube") {
    const id =
      dominio === "youtu.be"
        ? url.pathname.split("/")[1]
        : (url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1] ??
          (url.pathname === "/watch" ? url.searchParams.get("v") : null));
    if (id && /^[\w-]{6,20}$/.test(id)) {
      return { url: `https://www.youtube.com/watch?v=${id}`, plataforma };
    }
  }

  if (ehLoja(plataforma)) {
    // O que vem depois de "?" nas lojas é rastreamento ou afiliado.
    const asin = plataforma === "amazon" ? url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1] : undefined;
    if (asin) return { url: `https://${url.hostname}/dp/${asin.toUpperCase()}`, plataforma };
    url.search = "";
    return { url: url.toString(), plataforma };
  }

  for (const chave of [...url.searchParams.keys()]) {
    if (RASTREADORES.test(chave)) url.searchParams.delete(chave);
  }
  return { url: url.toString(), plataforma };
}

/** Separa os links reconhecidos do restante do texto (a nota do usuário). */
export function extrairLinks(texto: string): { links: Link[]; nota: string } {
  const links: Link[] = [];
  const nota = texto
    .replace(PADRAO_URL, (trecho) => {
      const semPontuacao = trecho.replace(/[)\].,;!?*_~]+$/, "");
      const link = normalizarLink(semPontuacao);
      if (!link) return trecho;
      if (!links.some((l) => l.url === link.url)) links.push(link);
      return trecho.slice(semPontuacao.length);
    })
    .replace(/\s+/g, " ")
    .trim();
  return { links, nota };
}

const EH_COMPARTILHAMENTO = /^\/share(\/|$)/;
const NAVEGADOR = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

/**
 * Links "compartilhar" do Instagram e do Facebook (/share/...) são só redirecionamentos para o
 * vídeo, e o yt-dlp não os reconhece. Segue o redirecionamento sem sair da mesma plataforma;
 * em qualquer dúvida, devolve o link original.
 */
export async function resolverCompartilhamento(link: Link, buscar: typeof fetch = fetch): Promise<Link> {
  if (link.plataforma !== "instagram" && link.plataforma !== "facebook") return link;
  if (!EH_COMPARTILHAMENTO.test(new URL(link.url).pathname)) return link;

  let atual = link.url;
  for (let salto = 0; salto < 3; salto++) {
    let resposta: Response;
    try {
      resposta = await buscar(atual, {
        redirect: "manual",
        headers: { "user-agent": NAVEGADOR },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return link;
    }
    const destino = resposta.headers.get("location");
    if (resposta.status < 300 || resposta.status >= 400 || !destino) return link;
    const proximo = normalizarLink(new URL(destino, atual).toString());
    if (!proximo || proximo.plataforma !== link.plataforma) return link;
    const caminho = new URL(proximo.url).pathname;
    // Mandar para o login significa que a plataforma não mostrou o vídeo.
    if (/^\/(accounts|login)(\/|$)/.test(caminho)) return link;
    if (!EH_COMPARTILHAMENTO.test(caminho)) return proximo;
    atual = proximo.url;
  }
  return link;
}
