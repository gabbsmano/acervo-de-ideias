// Testa a escolha do idioma com um modelo simulado.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Transcritor, transcreverCom } from "../src/transcribe.ts";

function simulado(marcaDetectada: number, idiomas: Record<string, number> | undefined) {
  const registro: { opcoes?: Record<string, unknown>; deteccoes: number; amostras?: number } = { deteccoes: 0 };
  const modelo = Object.assign(
    async (_audio: Float32Array, opcoes: Record<string, unknown>) => {
      registro.opcoes = opcoes;
      return { text: " texto " };
    },
    {
      processor: async (audio: Float32Array) => {
        registro.amostras = audio.length;
        return { input_features: "x" };
      },
      model: {
        generation_config: { decoder_start_token_id: 1, lang_to_id: idiomas },
        generate: async () => {
          registro.deteccoes++;
          return { tolist: () => [[1n, BigInt(marcaDetectada)]] };
        },
      },
    },
  ) as unknown as Transcritor;
  return { modelo, registro };
}

const idiomas = { "<|en|>": 10, "<|pt|>": 11 };
const audio = new Float32Array(16000 * 40);

test("detecta o idioma nos primeiros 30 segundos e transcreve nele", async (t) => {
  t.mock.method(console, "log", () => {});
  const { modelo, registro } = simulado(10, idiomas);
  assert.equal(await transcreverCom(modelo, audio, "auto"), "texto");
  assert.equal(registro.opcoes?.language, "en");
  assert.equal(registro.opcoes?.task, "transcribe");
  assert.equal(registro.amostras, 16000 * 30);
});

test("sem idioma reconhecido usa português", async (t) => {
  t.mock.method(console, "log", () => {});
  const { modelo, registro } = simulado(99, idiomas);
  await transcreverCom(modelo, audio, "auto");
  assert.equal(registro.opcoes?.language, "pt");
});

test("um idioma fixo dispensa a detecção", async () => {
  const { modelo, registro } = simulado(10, idiomas);
  await transcreverCom(modelo, audio, "portuguese");
  assert.equal(registro.deteccoes, 0);
  assert.equal(registro.opcoes?.language, "portuguese");
});

test("modelo só de inglês não recebe idioma", async () => {
  const { modelo, registro } = simulado(10, undefined);
  await transcreverCom(modelo, audio, "auto");
  assert.equal(registro.deteccoes, 0);
  assert.ok(!("language" in registro.opcoes!));
});
