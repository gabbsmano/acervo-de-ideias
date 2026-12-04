import { config } from "./config.ts";

/** Se a detecção não chegar a um idioma, assume o português. */
const IDIOMA_PADRAO = "pt";
const AMOSTRAS_PARA_DETECTAR = 30 * 16000;

/** As partes usadas do pipeline de reconhecimento de fala. */
export interface Transcritor {
  (audio: Float32Array, opcoes: Record<string, unknown>): Promise<{ text: string } | { text: string }[]>;
  processor(audio: Float32Array): Promise<{ input_features: unknown }>;
  model: {
    generation_config: {
      decoder_start_token_id: number;
      /** Ausente em modelos que só entendem inglês. */
      lang_to_id?: Record<string, number>;
    };
    generate(opcoes: Record<string, unknown>): Promise<{ tolist(): (number | bigint)[][] }>;
  };
}

let transcritor: Promise<Transcritor> | undefined;

async function carregar(): Promise<Transcritor> {
  // Importação tardia: a dependência é opcional e pesada.
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = config.pastaModelos;
  console.log(`Carregando o modelo de transcrição (${config.modeloTranscricao}). Na primeira vez ele é baixado.`);
  const criar = pipeline as unknown as (
    tarefa: string,
    modelo: string,
    opcoes: Record<string, unknown>,
  ) => Promise<Transcritor>;
  return criar("automatic-speech-recognition", config.modeloTranscricao, { dtype: "q8" });
}

/**
 * Pergunta ao modelo qual é o idioma dos primeiros 30 segundos: a primeira marca
 * que ele escreve, antes do texto, é a do idioma. A biblioteca não faz isso sozinha
 * e, sem um idioma informado, presume inglês.
 */
export async function detectarIdioma(modelo: Transcritor, audio: Float32Array): Promise<string | undefined> {
  const { decoder_start_token_id: inicio, lang_to_id: idiomas = {} } = modelo.model.generation_config;
  const { input_features } = await modelo.processor(audio.subarray(0, AMOSTRAS_PARA_DETECTAR));
  const saida = await modelo.model.generate({
    inputs: input_features,
    decoder_input_ids: [inicio],
    max_new_tokens: 1,
  });
  const marca = Number(saida.tolist()[0]?.at(-1));
  // "<|en|>" vira "en".
  return Object.entries(idiomas).find(([, id]) => id === marca)?.[0].slice(2, -2);
}

export async function transcreverCom(modelo: Transcritor, audio: Float32Array, idioma: string): Promise<string> {
  const multilingue = Boolean(modelo.model.generation_config.lang_to_id);
  let escolhido = idioma;
  if (multilingue && idioma === "auto") {
    const detectado = await detectarIdioma(modelo, audio);
    escolhido = detectado ?? IDIOMA_PADRAO;
    console.log(
      detectado ? `Idioma detectado na fala: ${detectado}` : "Não identifiquei o idioma da fala; usando português.",
    );
  }
  const resultado = await modelo(audio, {
    chunk_length_s: 30,
    stride_length_s: 5,
    // A transcrição fica no idioma falado; a tradução para o português é feita na análise.
    ...(multilingue ? { language: escolhido, task: "transcribe" } : {}),
  });
  const partes = Array.isArray(resultado) ? resultado : [resultado];
  return partes.map((p) => p.text).join(" ").trim();
}

/** Transcreve áudio mono a 16 kHz no próprio computador; nada é enviado para fora. */
export async function transcreverAudio(audio: Float32Array): Promise<string> {
  if (audio.length < 16000) return "";
  transcritor ??= carregar().catch((erro) => {
    transcritor = undefined;
    throw erro;
  });
  return transcreverCom(await transcritor, audio, config.idioma);
}
