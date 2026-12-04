import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config.ts";
import { type Link, resolverCompartilhamento } from "./links.ts";
import { transcreverAudio } from "./transcribe.ts";

const executar = promisify(execFile);

export interface Material {
  tituloOriginal?: string;
  autor?: string;
  legenda?: string;
  duracaoSegundos?: number;
  fala?: string;
  origemDaFala?: "legendas" | "transcrição";
  /** Imagens JPEG em base64, em ordem cronológica. */
  quadros: string[];
  /** Miniatura JPEG em base64 para a página web. */
  capa?: string;
  /** O que não deu para ler, em linguagem para o usuário. */
  avisos: string[];
}

export function materialVazio(): Material {
  return { quadros: [], avisos: [] };
}

function caminhoFfmpeg(): string {
  if (config.ffmpeg) return config.ffmpeg;
  const require = createRequire(import.meta.url);
  return (require("@ffmpeg-installer/ffmpeg") as { path: string }).path;
}

function argumentosYtDlp(): string[] {
  const args = [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    // Sem o extrator genérico, um redirecionamento não leva a sites arbitrários.
    "--use-extractors", "default,-generic",
    // O YouTube exige um interpretador JavaScript; usamos o próprio Node.
    "--js-runtimes", `node:${process.execPath}`,
    "--ffmpeg-location", caminhoFfmpeg(),
    "--socket-timeout", "30",
  ];
  if (config.arquivoCookies) args.push("--cookies", config.arquivoCookies);
  if (config.cookiesDoNavegador) args.push("--cookies-from-browser", config.cookiesDoNavegador);
  return args;
}

async function ytDlp(args: string[], timeout: number): Promise<string> {
  const { stdout } = await executar(config.ytDlp, [...argumentosYtDlp(), ...args], {
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

export function explicarFalha(erro: unknown): string {
  const e = erro as { code?: unknown; killed?: boolean; stderr?: string; message?: string };
  if (e.code === "ENOENT") return "o yt-dlp não está instalado (rode scripts/instalar-ytdlp.sh)";
  if (e.killed) return "o download demorou demais";
  const texto = `${e.stderr ?? ""} ${e.message ?? ""}`;
  if (/login|log in|cookies|sign in|private|rate.?limit|not available/i.test(texto)) {
    return "a plataforma exigiu login ou bloqueou o acesso";
  }
  if (/unsupported url|no video/i.test(texto)) return "não há vídeo que eu consiga baixar nesse link";
  return "não consegui abrir o vídeo";
}

/** Converte WebVTT em texto corrido, sem as repetições das legendas automáticas. */
export function textoDeVtt(vtt: string): string {
  const linhas: string[] = [];
  let dentroDeBloco = false;
  for (const bruta of vtt.split(/\r?\n/)) {
    if (bruta.includes("-->")) {
      dentroDeBloco = true;
      continue;
    }
    if (!bruta.trim()) {
      dentroDeBloco = false;
      continue;
    }
    if (!dentroDeBloco) continue;
    const linha = bruta
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .trim();
    if (linha && linha !== linhas.at(-1)) linhas.push(linha);
  }
  return linhas.join(" ");
}

async function duracaoDoArquivo(arquivo: string): Promise<number | undefined> {
  // "ffmpeg -i" sem saída termina com erro, mas informa a duração no stderr.
  const saida = await executar(caminhoFfmpeg(), ["-hide_banner", "-i", arquivo], { timeout: 30_000 })
    .then((r) => r.stderr)
    .catch((e: { stderr?: string }) => e.stderr ?? "");
  const m = saida.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined;
}

async function extrairQuadros(arquivo: string, pasta: string, duracao: number): Promise<string[]> {
  const total = Math.max(1, Math.min(config.quadros, Math.ceil(duracao / 2)));
  const quadros: string[] = [];
  for (let i = 0; i < total; i++) {
    const instante = (duracao * (i + 0.5)) / total;
    const saida = path.join(pasta, `quadro-${i}.jpg`);
    try {
      await executar(
        caminhoFfmpeg(),
        [
          "-hide_banner", "-loglevel", "error", "-y",
          "-ss", instante.toFixed(2), "-i", arquivo,
          "-frames:v", "1",
          "-vf", "scale=768:768:force_original_aspect_ratio=decrease",
          "-q:v", "4", saida,
        ],
        { timeout: 60_000 },
      );
      quadros.push((await readFile(saida)).toString("base64"));
    } catch {
      // Um quadro ilegível (ou arquivo só de áudio) não impede a análise.
    }
  }
  return quadros;
}

async function extrairCapa(arquivo: string, pasta: string, duracao: number): Promise<string | undefined> {
  const saida = path.join(pasta, "capa.jpg");
  try {
    await executar(
      caminhoFfmpeg(),
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-ss", (duracao * 0.3).toFixed(2), "-i", arquivo,
        "-frames:v", "1",
        "-vf", "scale=360:360:force_original_aspect_ratio=decrease",
        "-q:v", "6", saida,
      ],
      { timeout: 60_000 },
    );
    return (await readFile(saida)).toString("base64");
  } catch {
    return undefined;
  }
}

/** Converte uma imagem qualquer em material: uma versão para a análise e uma miniatura. */
export async function lerImagem(arquivo: string, material: Material, pasta: string): Promise<void> {
  const converter = async (lado: number, qualidade: number) => {
    const saida = path.join(pasta, `imagem-${lado}.jpg`);
    await executar(
      caminhoFfmpeg(),
      [
        "-hide_banner", "-loglevel", "error", "-y", "-i", arquivo, "-frames:v", "1",
        "-vf", `scale=${lado}:${lado}:force_original_aspect_ratio=decrease`,
        "-q:v", String(qualidade), saida,
      ],
      { timeout: 60_000 },
    );
    return (await readFile(saida)).toString("base64");
  };
  try {
    material.quadros = [await converter(1024, 3)];
    material.capa = await converter(360, 6);
  } catch {
    material.avisos.push("não consegui abrir a imagem");
  }
}

async function extrairAudio(arquivo: string, pasta: string): Promise<Float32Array> {
  const saida = path.join(pasta, "audio.f32");
  await executar(
    caminhoFfmpeg(),
    [
      "-hide_banner", "-loglevel", "error", "-y", "-i", arquivo,
      "-vn", "-ac", "1", "-ar", "16000", "-t", String(config.maxMinutos * 60),
      "-f", "f32le", saida,
    ],
    { timeout: 180_000 },
  );
  const bytes = await readFile(saida);
  const copia = new Uint8Array(bytes.subarray(0, bytes.length - (bytes.length % 4)));
  return new Float32Array(copia.buffer);
}

/** Lê um arquivo de vídeo local: quadros e, se não houver legendas, a fala. */
export async function lerArquivo(arquivo: string, material: Material, pasta: string): Promise<void> {
  const duracao = (await duracaoDoArquivo(arquivo)) ?? material.duracaoSegundos;
  if (duracao) {
    material.duracaoSegundos = duracao;
    material.quadros = await extrairQuadros(arquivo, pasta, duracao);
    material.capa = await extrairCapa(arquivo, pasta, duracao);
  }
  if (!material.quadros.length) material.avisos.push("não consegui extrair imagens do vídeo");

  if (material.fala || !config.transcrever) return;
  try {
    const fala = await transcreverAudio(await extrairAudio(arquivo, pasta));
    if (fala) {
      material.fala = fala;
      material.origemDaFala = "transcrição";
    }
  } catch (erro) {
    console.warn("Transcrição indisponível:", (erro as Error).message.slice(0, 300));
    material.avisos.push("não consegui transcrever o áudio");
  }
}

export async function comPastaTemporaria<T>(uso: (pasta: string) => Promise<T>): Promise<T> {
  const pasta = await mkdtemp(path.join(tmpdir(), "acervo-"));
  try {
    return await uso(pasta);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}

/** Nunca lança erro por falha da plataforma: devolve o que conseguiu, com avisos. */
export async function lerLink(original: Link): Promise<Material> {
  const material = materialVazio();
  const link = await resolverCompartilhamento(original);

  let info: Record<string, unknown>;
  try {
    info = JSON.parse(await ytDlp(["--dump-single-json", "--skip-download", "--", link.url], 90_000));
  } catch (erro) {
    console.warn("yt-dlp:", ((erro as { stderr?: string }).stderr || (erro as Error).message).slice(0, 500));
    material.avisos.push(explicarFalha(erro));
    return material;
  }

  const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  material.tituloOriginal = texto(info.title);
  material.autor = texto(info.uploader) ?? texto(info.channel);
  material.legenda = texto(info.description);
  if (typeof info.duration === "number") material.duracaoSegundos = info.duration;

  if (info.is_live === true) {
    material.avisos.push("é uma transmissão ao vivo; li apenas a descrição");
    return material;
  }

  await comPastaTemporaria(async (pasta) => {
    try {
      await ytDlp(
        [
          "--skip-download", "--write-subs", "--write-auto-subs",
          "--sub-langs", "pt,pt-BR,pt-orig,en-orig,en",
          "--sub-format", "vtt", "-o", path.join(pasta, "legenda.%(ext)s"),
          "--", link.url,
        ],
        90_000,
      );
    } catch {
      // Legendas são opcionais; abaixo usamos as que tiverem sido salvas.
    }
    const legendas = (await readdir(pasta)).filter((f) => f.endsWith(".vtt"));
    const preferida = legendas.find((f) => /\.pt/i.test(f)) ?? legendas[0];
    if (preferida) {
      const fala = textoDeVtt(await readFile(path.join(pasta, preferida), "utf8"));
      if (fala) {
        material.fala = fala;
        material.origemDaFala = "legendas";
      }
    }

    if ((material.duracaoSegundos ?? 0) > config.maxMinutos * 60) {
      material.avisos.push(`vídeo com mais de ${config.maxMinutos} min; não baixei as imagens`);
      return;
    }

    try {
      await ytDlp(
        [
          "-f", "bv*[height<=480]+ba/b[height<=480]/bv*+ba/b",
          "-S", "res:480",
          "--max-filesize", `${config.maxMegabytes}M`,
          "-o", path.join(pasta, "video.%(ext)s"),
          "--", link.url,
        ],
        300_000,
      );
    } catch (erro) {
      material.avisos.push(explicarFalha(erro));
      return;
    }
    const video = (await readdir(pasta)).find((f) => f.startsWith("video.") && !/\.(part|ytdl)$/.test(f));
    if (!video) {
      material.avisos.push("o vídeo passou do tamanho máximo ou não pôde ser baixado");
      return;
    }
    await lerArquivo(path.join(pasta, video), material, pasta);
  });

  return material;
}
