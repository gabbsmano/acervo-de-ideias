// Mostra o que o bot consegue ler de um link, sem Telegram.
// Uso: npm run testar-link -- <link>            (só leitura, sem custo)
//      npm run testar-link -- <link> --analisar  (chama a API do Claude, com custo)
import { criarInteligencia, explicarErroDaIA } from "./ai.ts";
import { normalizarLink } from "./links.ts";
import { lerQualquerLink } from "./leitor.ts";

const argumentos = process.argv.slice(2);
const link = normalizarLink(argumentos.find((a) => !a.startsWith("--")) ?? "");
if (!link) {
  console.error("Informe um link de vídeo ou de produto das plataformas reconhecidas.");
  process.exit(1);
}

const material = await lerQualquerLink(link);
console.log({
  link: link.url,
  titulo: material.tituloOriginal,
  autor: material.autor,
  duracaoSegundos: material.duracaoSegundos,
  legenda: material.legenda?.slice(0, 200),
  fala: material.fala?.slice(0, 300),
  origemDaFala: material.origemDaFala,
  imagens: material.quadros.length,
  avisos: material.avisos,
});

if (argumentos.includes("--analisar")) {
  try {
    console.log(
      await criarInteligencia().analisar({ material, url: link.url, plataforma: link.plataforma, pastas: [] }),
    );
  } catch (erro) {
    console.error(explicarErroDaIA(erro));
    process.exitCode = 1;
  }
}
