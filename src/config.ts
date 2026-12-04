import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const env = (nome: string) => process.env[nome]?.trim() || undefined;

function numero(nome: string, padrao: number): number {
  const valor = Number(env(nome));
  return Number.isFinite(valor) && valor > 0 ? valor : padrao;
}

const dados = path.resolve(raiz, env("PASTA_DADOS") ?? "dados");
const ytDlpLocal = path.join(raiz, "bin", "yt-dlp");

export const config = {
  pastaDados: dados,
  pastaAcervo: path.join(dados, "acervo"),
  pastaModelos: path.join(dados, "modelos"),
  banco: path.join(dados, "acervo.db"),

  modelo: env("CLAUDE_MODEL") ?? "claude-opus-5-5",
  tokenTelegram: env("TELEGRAM_BOT_TOKEN"),
  usuariosPermitidos: (env("TELEGRAM_USUARIOS") ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0),

  urlDoSite: env("SITE_URL"),
  segredoDoSite: env("SITE_SEGREDO_SINCRONIA"),
  segundosEntreSincronias: Math.max(10, numero("SITE_INTERVALO_SEGUNDOS", 30)),

  ytDlp: env("YTDLP_PATH") ?? (existsSync(ytDlpLocal) ? ytDlpLocal : "yt-dlp"),
  ffmpeg: env("FFMPEG_PATH"),
  arquivoCookies: env("YTDLP_COOKIES_FILE"),
  cookiesDoNavegador: env("YTDLP_COOKIES_FROM_BROWSER"),

  maxMinutos: numero("MAX_MINUTOS_VIDEO", 20),
  maxMegabytes: numero("MAX_MEGABYTES_VIDEO", 200),
  quadros: Math.min(20, Math.round(numero("QUADROS_POR_VIDEO", 10))),

  transcrever: env("TRANSCREVER") !== "nao",
  modeloTranscricao: env("MODELO_TRANSCRICAO") ?? "onnx-community/whisper-base",
  idioma: env("IDIOMA_FALA") ?? "auto",
};
