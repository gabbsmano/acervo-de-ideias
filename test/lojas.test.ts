import assert from "node:assert/strict";
import { test } from "node:test";
import { extrairLinks, normalizarLink } from "../src/links.ts";
import { baixarPagina, extrairProduto, imagemPermitida, lerProduto, nomeNoLink } from "../src/loja.ts";

test("reconhece as quatro lojas e limpa rastreamento", () => {
  const casos: [string, string, string][] = [
    ["https://www.amazon.com.br/Cafeteira-X/dp/b0abcd1234/ref=sr_1_1?tag=afiliado", "amazon", "https://www.amazon.com.br/dp/B0ABCD1234"],
    ["https://shopee.com.br/Caneca-i.1.2?sp_atk=x", "shopee", "https://shopee.com.br/Caneca-i.1.2"],
    ["https://produto.mercadolivre.com.br/MLB-123-caneca-_JM?pdp=1#x", "mercadolivre", "https://produto.mercadolivre.com.br/MLB-123-caneca-_JM"],
    ["https://pt.aliexpress.com/item/100500.html?spm=a", "aliexpress", "https://pt.aliexpress.com/item/100500.html"],
    ["https://s.shopee.com.br/AbC12", "shopee", "https://s.shopee.com.br/AbC12"],
    ["https://meli.la/2xYz", "mercadolivre", "https://meli.la/2xYz"],
    ["https://amzn.to/3abc", "amazon", "https://amzn.to/3abc"],
    ["https://a.aliexpress.com/_mXyz", "aliexpress", "https://a.aliexpress.com/_mXyz"],
  ];
  for (const [entrada, plataforma, url] of casos) assert.deepEqual(normalizarLink(entrada), { url, plataforma }, entrada);
  assert.equal(normalizarLink("https://amazon.com.br.exemplo.com/dp/B0ABCD1234"), null);
  assert.equal(extrairLinks("olha s.shopee.com.br/AbC e amzn.to/x1").links.length, 2);
});

const pagina = `<html><head><title>Shopee Brasil</title>
<meta property="og:title" content="Caneca &amp; pires">
<meta property="og:image" content="https://down-br.img.susercontent.com/file/abc">
<script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Caneca térmica","description":"Mantém quente","brand":{"name":"Marca"},"offers":{"price":"39.90","priceCurrency":"BRL"}}]}</script></head></html>`;

test("extrai nome, preço, marca e imagem da página", () => {
  assert.deepEqual(extrairProduto(pagina), {
    nome: "Caneca térmica",
    descricao: "Mantém quente",
    preco: "BRL 39.90",
    marca: "Marca",
    imagem: "https://down-br.img.susercontent.com/file/abc",
  });
  assert.deepEqual(extrairProduto("<title>Robot Check</title>"), {});
  assert.deepEqual(extrairProduto("<title>Shopee Brasil | Ofertas</title>"), {});
});

const link = normalizarLink("https://s.shopee.com.br/AbC")! as { url: string; plataforma: "shopee" };

test("segue o link curto sem sair da loja nem aceitar endereços internos", async () => {
  const pedidos: string[] = [];
  const seguir = (destinos: string[]): typeof fetch => async (url) => {
    pedidos.push(String(url));
    const destino = destinos.shift();
    return destino ? new Response(null, { status: 302, headers: { location: destino } }) : new Response(pagina);
  };
  assert.ok(await baixarPagina(link, seguir(["https://shopee.com.br/produto?x=1"])));
  for (const ruim of ["https://exemplo.com/x", "http://127.0.0.1/x", "https://www.amazon.com.br/x", "https://shopee.com.br/verify/captcha"]) {
    pedidos.length = 0;
    assert.equal(await baixarPagina(link, seguir([ruim])), undefined, ruim);
    assert.equal(pedidos.length, 1);
  }
});

test("imagem só é baixada dos servidores de imagem das lojas", () => {
  assert.ok(imagemPermitida("//down-br.img.susercontent.com/a"));
  assert.ok(imagemPermitida("https://http2.mlstatic.com/a.webp"));
  for (const ruim of ["https://exemplo.com/a.jpg", "https://127.0.0.1/a", "https://susercontent.com.exemplo.com/a", "file:///etc/passwd"]) {
    assert.equal(imagemPermitida(ruim), undefined, ruim);
  }
});

test("bloqueio da loja vira aviso, sem erro", async (t) => {
  t.mock.method(console, "warn", () => {});
  const bloqueado: typeof fetch = async () => new Response("não", { status: 403 });
  assert.match((await lerProduto(link, bloqueado)).avisos[0]!, /não deixou ler/);
  const semRede: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal((await lerProduto(link, semRede)).tituloOriginal, undefined);
});

test("produto lido vira material para a análise", async () => {
  const buscar: typeof fetch = async (url) =>
    String(url).includes("susercontent") ? new Response("", { status: 404 }) : new Response(pagina);
  const m = await lerProduto(link, buscar);
  assert.equal(m.tituloOriginal, "Caneca térmica");
  assert.match(m.legenda!, /BRL 39\.90/);
});

test("lê a página da Amazon pelo corpo e limpa o título do AliExpress", () => {
  const amazon = extrairProduto(`<span class="a-price">R$ 9,99</span><span id="productTitle" class="x">  Garrafa Inox  </span>
<img data-old-hires="https://m.media-amazon.com/images/I/a.jpg"><div id="feature-bullets"><ul><li><span>Quente por 12h</span></li><li>Leve</li></ul></div>`);
  assert.deepEqual(amazon, { nome: "Garrafa Inox", descricao: "Quente por 12h\nLeve", imagem: "https://m.media-amazon.com/images/I/a.jpg" });
  const ali = extrairProduto(`<meta property="og:title" content="Fone Tws - Loja Store - AliExpress 44">
<meta property="og:description" content="Smarter Shopping, Better Living! Aliexpress.com">`);
  assert.equal(ali.nome, "Fone Tws");
  assert.equal(ali.descricao, undefined);
});

test("aproveita o nome escrito no endereço quando a loja bloqueia", async () => {
  assert.equal(nomeNoLink("https://shopee.com.br/Garrafa-T%C3%A9rmica-950ml-i.442913304.20097762774"), "Garrafa Térmica 950ml");
  assert.equal(nomeNoLink("https://produto.mercadolivre.com.br/MLB-3815608837-garrafa-termica-1l-_JM"), "garrafa termica 1l");
  assert.equal(nomeNoLink("https://www.mercadolivre.com.br/echo-dot-5a-geracao/p/MLB19798935"), "echo dot 5a geracao");
  assert.equal(nomeNoLink("https://shopee.com.br/product/1/2"), undefined);
  const curto: typeof fetch = async (url) =>
    String(url).includes("s.shopee")
      ? new Response(null, { status: 302, headers: { location: "https://shopee.com.br/Caneca-de-Louca-i.1.2" } })
      : new Response("", { status: 403 });
  const m = await lerProduto(link, curto);
  assert.equal(m.tituloOriginal, "Caneca de Louca");
  assert.equal(m.avisos.length, 1);
});
