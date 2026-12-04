import { ehLoja, type Link } from "./links.ts";
import { lerProduto } from "./loja.ts";
import { lerLink as lerVideo, type Material } from "./video.ts";

/** Escolhe como ler o link: página de produto ou vídeo. */
export function lerQualquerLink(link: Link): Promise<Material> {
  const { plataforma } = link;
  return ehLoja(plataforma) ? lerProduto({ url: link.url, plataforma }) : lerVideo(link);
}
