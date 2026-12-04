// Site local para experimentar, com dados apenas na memória. Uso: node site/dev.js
// Os valores abaixo são de demonstração e só valem neste endereço local.
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { memoria } from "./lib/armazem.js";
import { criarSite } from "./lib/site.js";

const SENHA = "senha-de-demonstracao";
const SEGREDO = "segredo-de-demonstracao-apenas-para-uso-local";
const PORTA = Number(process.env.PORT ?? 4310);

const raiz = path.dirname(fileURLToPath(import.meta.url));
const cabecalhos = Object.fromEntries(
  JSON.parse(readFileSync(path.join(raiz, "vercel.json"), "utf8")).headers[0].headers.map((h) => [h.key, h.value]),
);
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const site = criarSite({ armazem: memoria(), senha: SENHA, segredo: SEGREDO });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  for (const [nome, valor] of Object.entries(cabecalhos)) res.setHeader(nome, valor);

  if (url.pathname.startsWith("/api/")) {
    const partes = [];
    for await (const parte of req) partes.push(parte);
    const resposta = await site(
      url.pathname.slice(5),
      new Request(url, {
        method: req.method,
        headers: req.headers,
        body: partes.length ? Buffer.concat(partes) : undefined,
      }),
    );
    res.writeHead(resposta.status, Object.fromEntries(resposta.headers));
    res.end(Buffer.from(await resposta.arrayBuffer()));
    return;
  }

  const nome = url.pathname === "/" ? "index.html" : path.basename(url.pathname);
  const arquivo = path.join(raiz, "public", nome);
  if (!statSync(arquivo, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end("Não encontrado");
    return;
  }
  res.writeHead(200, { "content-type": TIPOS[path.extname(arquivo)] ?? "application/octet-stream" });
  createReadStream(arquivo).pipe(res);
}).listen(PORTA, "127.0.0.1", () => {
  console.log(`Site de demonstração: http://localhost:${PORTA}  (senha: ${SENHA})`);
  console.log(`Para o bot sincronizar com ele: SITE_URL=http://localhost:${PORTA} SITE_SEGREDO_SINCRONIA=${SEGREDO}`);
});
