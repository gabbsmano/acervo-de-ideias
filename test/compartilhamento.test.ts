import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizarLink, resolverCompartilhamento } from "../src/links.ts";

const instagram = normalizarLink("https://www.instagram.com/share/BAc8aighoj")!;


/** Servidor falso: devolve, em ordem, os redirecionamentos pedidos. */
function redirecionando(...destinos: (string | null)[]): { buscar: typeof fetch; pedidos: string[] } {
  const pedidos: string[] = [];
  const buscar: typeof fetch = async (url, init) => {
    pedidos.push(String(url));
    assert.equal(init?.redirect, "manual");
    const destino = destinos.shift();
    return destino ? new Response(null, { status: 302, headers: { location: destino } }) : new Response("ok", { status: 200 });
  };
  return { buscar, pedidos };
}

test("link de compartilhamento do Instagram vira o endereço do vídeo, sem rastreadores", async () => {
  const { buscar, pedidos } = redirecionando("https://www.instagram.com/reel/DgdeOSpimye/?jplx=MWNyZGlsaGU5N3dtdw%3D%3D");
  const resolvido = await resolverCompartilhamento(instagram, buscar);
  assert.equal(resolvido.url, "https://www.instagram.com/reel/DgdeOSpimye/");
  assert.equal(resolvido.plataforma, "instagram");
  assert.deepEqual(pedidos, ["https://www.instagram.com/share/BAc8aighoj"]);
});

test("segue até três redirecionamentos de compartilhamento", async () => {
  const { buscar } = redirecionando(
    "https://www.instagram.com/share/reel/ABC/",
    "https://www.instagram.com/reel/XYZ123/",
  );
  assert.equal((await resolverCompartilhamento(instagram, buscar)).url, "https://www.instagram.com/reel/XYZ123/");
});

test("links comuns não geram nenhum pedido", async () => {
  const { buscar, pedidos } = redirecionando();
  const reel = normalizarLink("https://www.instagram.com/reel/C1a2b3/")!;
  const youtube = normalizarLink("https://youtu.be/abc123XYZ")!;
  assert.equal(await resolverCompartilhamento(reel, buscar), reel);
  assert.equal(await resolverCompartilhamento(youtube, buscar), youtube);
  assert.deepEqual(pedidos, []);
});

test("na dúvida, devolve o link original", async () => {
  for (const destino of [
    "https://exemplo.com/reel/x/",
    "https://www.facebook.com/reel/123/",
    "https://www.instagram.com/accounts/login/?next=%2Fshare%2FBAc8aighoj",
    "https://l.instagram.com/?u=http%3A%2F%2F127.0.0.1",
    null,
  ]) {
    const { buscar } = redirecionando(destino);
    assert.equal(await resolverCompartilhamento(instagram, buscar), instagram, String(destino));
  }
  const semRede: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await resolverCompartilhamento(instagram, semRede), instagram);
});

test("o Facebook também usa links de compartilhamento", async () => {
  const facebook = normalizarLink("https://www.facebook.com/share/v/1AbCdE/")!;
  const { buscar } = redirecionando("https://www.facebook.com/watch/?v=123456&mibextid=x");
  assert.equal((await resolverCompartilhamento(facebook, buscar)).url, "https://www.facebook.com/watch/?v=123456");
});
