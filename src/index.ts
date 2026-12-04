import { criarInteligencia } from "./ai.ts";
import { Bot } from "./bot.ts";
import { config } from "./config.ts";
import { Pastas } from "./export.ts";
import { Acervo } from "./store.ts";
import { Sincronizador } from "./sync.ts";
import { Telegram } from "./telegram.ts";
import { lerQualquerLink } from "./leitor.ts";
import { resolverCompartilhamento } from "./links.ts";

if (!config.tokenTelegram) {
  console.error("Falta TELEGRAM_BOT_TOKEN no arquivo .env. Crie um bot com o @BotFather (veja o README).");
  process.exit(1);
}

const acervo = new Acervo(config.banco);
const bot = new Bot({
  acervo,
  pastas: new Pastas(config.pastaAcervo),
  ia: criarInteligencia(),
  lerLink: lerQualquerLink,
  resolverLink: (link) => resolverCompartilhamento(link),
});

console.log(`Acervo em: ${config.pastaAcervo}`);
console.log(`Modelo: ${config.modelo}`);
if (config.urlDoSite && config.segredoDoSite) {
  const sincronia = new Sincronizador({ url: config.urlDoSite, segredo: config.segredoDoSite, acervo, bot });
  console.log(`Página web: ${sincronia.endereco}`);
  void sincronia.iniciar(config.segundosEntreSincronias);
} else {
  console.log("Página web desligada (preencha SITE_URL e SITE_SEGREDO_SINCRONIA para ativar).");
}

await new Telegram({
  token: config.tokenTelegram,
  bot,
  acervo,
  permitidos: config.usuariosPermitidos,
}).iniciar();
