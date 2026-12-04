// Liga o site às variáveis de ambiente da Vercel.
import { redisRest } from "./armazem.js";
import { criarSite, SEGREDO_MINIMO, SENHA_MINIMA } from "./site.js";

let site;

function configurar(env) {
  const senha = env.SITE_SENHA ?? "";
  const segredo = env.SITE_SEGREDO_SINCRONIA ?? "";
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  const faltas = [
    senha.length < SENHA_MINIMA && `SITE_SENHA (mínimo de ${SENHA_MINIMA} caracteres)`,
    segredo.length < SEGREDO_MINIMO && `SITE_SEGREDO_SINCRONIA (mínimo de ${SEGREDO_MINIMO} caracteres)`,
    !(url && token) && "banco Redis (KV_REST_API_URL e KV_REST_API_TOKEN)",
  ].filter(Boolean);
  if (faltas.length) {
    console.error("Site sem configuração:", faltas.join("; "));
    return undefined;
  }
  return criarSite({ armazem: redisRest(url, token), senha, segredo });
}

export async function atender(rota, request) {
  site ??= configurar(process.env);
  if (!site) return Response.json({ erro: "O site ainda não foi configurado. Veja os logs." }, { status: 503 });
  return site(rota, request);
}
