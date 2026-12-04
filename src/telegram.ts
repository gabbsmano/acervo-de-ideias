// Conexão com a API oficial de bots do Telegram (https://core.telegram.org/bots/api).
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { AJUDA, type Bot, type LeitorDeArquivo, type Responder } from "./bot.ts";
import type { Acervo } from "./store.ts";
import { comPastaTemporaria, lerArquivo, lerImagem, materialVazio } from "./video.ts";

/** Limite do Telegram para um bot baixar arquivos. */
export const LIMITE_ARQUIVO_MB = 20;
const LIMITE_TEXTO = 4000;
/** Pausas entre as tentativas imediatas de envio, em milissegundos. */
const PAUSAS_DE_ENVIO = [1000, 4000];
/** Com resposta esperando para sair, a busca de mensagens volta mais cedo para reenviar. */
const ESPERA_COM_ENVIO_PENDENTE = 10;
const NAO_ENTENDI = "Não entendi. Mande um link, uma foto, *ideia* e o texto, ou *ajuda*.";

interface Arquivo {
  file_id: string;
  file_size?: number;
  mime_type?: string;
}

interface Entidade {
  type: string;
  url?: string;
}

export interface Mensagem {
  chat: { id: number; type: string };
  from?: { id: number; first_name?: string };
  text?: string;
  caption?: string;
  entities?: Entidade[];
  caption_entities?: Entidade[];
  video?: Arquivo;
  /** A mesma foto em vários tamanhos. */
  photo?: Arquivo[];
  document?: Arquivo;
}

export interface Atualizacao {
  update_id: number;
  message?: Mensagem;
}

export class ErroDoTelegram extends Error {
  codigo: number;
  esperaSegundos: number | undefined;

  constructor(codigo: number, descricao: string, esperaSegundos?: number) {
    super(`Telegram ${codigo}: ${descricao}`);
    this.codigo = codigo;
    this.esperaSegundos = esperaSegundos;
  }
}

/** Falhas de rede, excesso de pedidos e erros do servidor passam; os demais se repetem sempre. */
const vaiPassar = (erro: unknown) => !(erro instanceof ErroDoTelegram) || erro.codigo === 429 || erro.codigo >= 500;

/** Divide respostas longas em partes aceitas pelo Telegram, de preferência entre linhas. */
export function dividir(texto: string, limite = LIMITE_TEXTO): string[] {
  const partes: string[] = [];
  let resto = texto;
  while (resto.length > limite) {
    let corte = resto.lastIndexOf("\n", limite);
    if (corte < limite / 2) corte = resto.lastIndexOf(" ", limite);
    if (corte < limite / 2) corte = limite;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte).replace(/^\s+/, "");
  }
  if (resto) partes.push(resto);
  return partes;
}

/** Converte as marcações *negrito* e _itálico_ das respostas em HTML do Telegram. */
export function paraHtml(texto: string): string {
  const partes = texto.split("```");
  // Entre pares de ``` o texto vai como bloco para copiar, sem outra formatação.
  if (partes.length % 2 === 0) return formatar(texto);
  return partes
    .map((parte, n) => (n % 2 ? `<pre>${escapar(parte.replace(/^\n|\n$/g, ""))}</pre>` : formatar(parte)))
    .join("");
}

const escapar = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function formatar(texto: string): string {
  return escapar(texto)
    .replace(/(?<![\p{L}\p{N}*/])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/gu, "<b>$1</b>")
    .replace(/^_(.+)_$/gm, "<i>$1</i>");
}

/** Texto da mensagem mais os links escondidos atrás de palavras (comum em encaminhadas). */
function textoCompleto(m: Mensagem): string {
  const texto = m.text ?? m.caption ?? "";
  const escondidos = (m.entities ?? m.caption_entities ?? [])
    .flatMap((e) => (e.type === "text_link" && e.url ? [e.url] : []))
    .filter((url) => !texto.includes(url));
  return [texto, ...escondidos].join(" ").trim();
}

export interface OpcoesDoTelegram {
  token: string;
  bot: Bot;
  acervo: Acervo;
  /** Ids de usuários autorizados. Vazio: o dono é definido pelo código de vínculo. */
  permitidos?: number[];
  fetch?: typeof fetch;
  pausasDeEnvio?: number[];
}

export class Telegram {
  private token: string;
  private bot: Bot;
  private acervo: Acervo;
  private permitidos: number[];
  private buscar: typeof fetch;
  private pausasDeEnvio: number[];
  private saida: Promise<void> = Promise.resolve();
  /** Código de uso único que vincula o bot ao dono; some depois de usado. */
  codigo: string | undefined;

  constructor(opcoes: OpcoesDoTelegram) {
    this.token = opcoes.token;
    this.bot = opcoes.bot;
    this.acervo = opcoes.acervo;
    this.permitidos = opcoes.permitidos ?? [];
    this.buscar = opcoes.fetch ?? fetch;
    this.pausasDeEnvio = opcoes.pausasDeEnvio ?? PAUSAS_DE_ENVIO;
    if (!this.autorizados().length) this.codigo = randomBytes(12).toString("hex");
  }

  private autorizados(): number[] {
    if (this.permitidos.length) return this.permitidos;
    const dono = Number(this.acervo.ajuste("donoTelegram"));
    return dono ? [dono] : [];
  }

  async chamar<T>(metodo: string, corpo: Record<string, unknown> = {}, timeout = 30_000): Promise<T> {
    const resposta = await this.buscar(`https://api.telegram.org/bot${this.token}/${metodo}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(timeout),
    });
    const dados = (await resposta.json()) as {
      ok: boolean;
      result?: T;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
    };
    if (!dados.ok) {
      throw new ErroDoTelegram(
        dados.error_code ?? resposta.status,
        dados.description ?? "erro desconhecido",
        dados.parameters?.retry_after,
      );
    }
    return dados.result as T;
  }

  /**
   * Entrega uma resposta. Se a conexão falhar, ela fica guardada no banco e é
   * reenviada depois; por isso uma falha de envio nunca interrompe quem chamou.
   */
  async enviar(chat: number, texto: string): Promise<void> {
    for (const parte of dividir(texto)) this.acervo.guardarEnvio(chat, parte);
    await this.entregarPendentes();
  }

  /** Um envio de cada vez, na ordem em que as respostas foram criadas. */
  entregarPendentes(): Promise<void> {
    this.saida = this.saida
      .then(() => this.esvaziarSaida())
      .catch((erro) => console.error("Falha ao reenviar respostas:", this.semToken(erro)));
    return this.saida;
  }

  private async esvaziarSaida(): Promise<void> {
    for (let envio = this.acervo.proximoEnvio(); envio; envio = this.acervo.proximoEnvio()) {
      try {
        await this.transmitir(envio.chat, envio.texto);
      } catch (erro) {
        const motivo = this.semToken(erro).split("\n")[0];
        if (vaiPassar(erro)) {
          console.warn(`Resposta guardada para enviar depois: ${motivo}`);
          return;
        }
        console.error(`O Telegram recusou uma resposta, que foi descartada: ${motivo}`);
      }
      this.acervo.concluirEnvio(envio.id);
    }
  }

  private async transmitir(chat: number, texto: string): Promise<void> {
    const corpo = {
      chat_id: chat,
      text: paraHtml(texto),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    };
    for (let tentativa = 0; ; tentativa++) {
      try {
        await this.chamar("sendMessage", corpo);
        return;
      } catch (erro) {
        const pausa = this.pausasDeEnvio[tentativa];
        if (pausa === undefined || !vaiPassar(erro)) throw erro;
        // O Telegram limita o ritmo de envio e informa quanto esperar.
        const pedida = erro instanceof ErroDoTelegram ? erro.esperaSegundos : undefined;
        await esperar(pedida ? pedida * 1000 : pausa);
      }
    }
  }

  private leitor(arquivo: Arquivo, especie: "vídeo" | "imagem"): LeitorDeArquivo {
    return () =>
      comPastaTemporaria(async (pasta) => {
        const { file_path } = await this.chamar<{ file_path: string }>("getFile", { file_id: arquivo.file_id });
        const resposta = await this.buscar(`https://api.telegram.org/file/bot${this.token}/${file_path}`, {
          signal: AbortSignal.timeout(120_000),
        });
        if (!resposta.ok) throw new Error(`o Telegram não entregou o arquivo (${resposta.status})`);
        const destino = path.join(pasta, especie === "vídeo" ? "video.mp4" : "imagem");
        await writeFile(destino, Buffer.from(await resposta.arrayBuffer()));
        const material = materialVazio();
        await (especie === "vídeo" ? lerArquivo : lerImagem)(destino, material, pasta);
        return material;
      });
  }

  async tratar(atualizacao: Atualizacao): Promise<void> {
    const m = atualizacao.message;
    // Somente conversas privadas: em grupos, outras pessoas veriam o acervo.
    if (!m?.from || m.chat.type !== "private") return;

    const texto = textoCompleto(m);
    const [primeira = "", argumento = ""] = texto.split(/\s+/);
    const inicio = /^\/start(@\w+)?$/i.test(primeira);
    const responder: Responder = (resposta) => this.enviar(m.chat.id, resposta);

    if (!this.autorizados().includes(m.from.id)) {
      // Estranhos não recebem resposta nenhuma.
      if (this.codigo && inicio && argumento === this.codigo) {
        this.acervo.ajustar("donoTelegram", String(m.from.id));
        this.codigo = undefined;
        console.log(`Bot vinculado ao usuário ${m.from.first_name ?? ""} (id ${m.from.id}).`);
        await responder(`Pronto, este bot agora é seu.\n\n${AJUDA}`);
      }
      return;
    }
    if (inicio) {
      await responder(AJUDA);
      return;
    }

    const imagem =
      m.photo?.filter((f) => (f.file_size ?? 0) <= LIMITE_ARQUIVO_MB * 1024 * 1024).at(-1) ??
      (m.document?.mime_type?.startsWith("image/") ? m.document : undefined);
    if (imagem) {
      if ((imagem.file_size ?? 0) > LIMITE_ARQUIVO_MB * 1024 * 1024) {
        await responder(`O Telegram só deixa bots baixarem arquivos de até ${LIMITE_ARQUIVO_MB} MB.`);
        return;
      }
      await this.bot.imagem(texto, this.leitor(imagem, "imagem"), responder);
      return;
    }

    const video = m.video ?? (m.document?.mime_type?.startsWith("video/") ? m.document : undefined);
    if (video) {
      if ((video.file_size ?? 0) > LIMITE_ARQUIVO_MB * 1024 * 1024) {
        // Se a legenda trouxer um link, ele ainda pode ser salvo normalmente.
        await responder(`O Telegram só deixa bots baixarem arquivos de até ${LIMITE_ARQUIVO_MB} MB.`);
        if (/https?:\/\//i.test(texto)) await this.bot.texto(texto, responder);
        return;
      }
      await this.bot.video(texto, this.leitor(video, "vídeo"), responder);
      return;
    }

    let respondeu = false;
    if (texto) {
      await this.bot.texto(texto.replace(/^(\/\w+)@\w+/, "$1"), (resposta) => {
        respondeu = true;
        return responder(resposta);
      });
    }
    if (!respondeu) await responder(NAO_ENTENDI);
  }

  /** Busca uma leva de mensagens (espera longa) e trata cada uma. */
  async rodada(segundos = 50): Promise<void> {
    await this.entregarPendentes();
    const segundosDeEspera = this.acervo.proximoEnvio() ? Math.min(segundos, ESPERA_COM_ENVIO_PENDENTE) : segundos;
    const atualizacoes = await this.chamar<Atualizacao[]>(
      "getUpdates",
      {
        offset: Number(this.acervo.ajuste("proximaAtualizacao") ?? 0),
        timeout: segundosDeEspera,
        allowed_updates: ["message"],
      },
      (segundosDeEspera + 15) * 1000,
    );
    for (const atualizacao of atualizacoes) {
      // Avança antes de tratar: uma mensagem problemática não é repetida para sempre.
      this.acervo.ajustar("proximaAtualizacao", String(atualizacao.update_id + 1));
      try {
        await this.tratar(atualizacao);
      } catch (erro) {
        console.error("Erro ao tratar mensagem:", this.semToken(erro));
      }
    }
  }

  private semToken(erro: unknown): string {
    const e = erro as Error;
    return `${e.stack ?? e.message ?? e}`.replaceAll(this.token, "<token>");
  }

  async iniciar(): Promise<never> {
    let falhas = 0;
    let apresentado = false;
    for (;;) {
      try {
        if (!apresentado) {
          const eu = await this.chamar<{ username: string }>("getMe");
          await this.chamar("setMyCommands", {
            commands: [
              { command: "ajuda", description: "Como usar o acervo" },
              { command: "pastas", description: "Listar as pastas" },
            ],
          });
          apresentado = true;
          console.log(`Conectado como @${eu.username}.`);
          if (this.codigo) {
            console.log("\nPara vincular o bot a você, abra este link no Telegram e toque em Iniciar:");
            console.log(`https://t.me/${eu.username}?start=${this.codigo}`);
            console.log(`(ou mande ao bot: /start ${this.codigo})\n`);
          }
        }
        await this.rodada();
        falhas = 0;
      } catch (erro) {
        if (erro instanceof ErroDoTelegram && (erro.codigo === 401 || erro.codigo === 404)) {
          console.error("O Telegram recusou o token. Confira TELEGRAM_BOT_TOKEN no arquivo .env.");
          process.exit(1);
        }
        if (erro instanceof ErroDoTelegram && erro.codigo === 409) {
          console.error("Outra instância usa este bot (ou há um webhook configurado). Feche a outra.");
        } else {
          console.error("Falha ao falar com o Telegram:", this.semToken(erro).split("\n")[0]);
        }
        const segundos =
          erro instanceof ErroDoTelegram && erro.esperaSegundos
            ? erro.esperaSegundos
            : Math.min(60, 2 ** ++falhas);
        await esperar(segundos * 1000);
      }
    }
  }
}
