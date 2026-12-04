// Mantém a cópia do acervo na página web e aplica as mudanças pedidas por lá.
// O banco deste computador é a fonte da verdade.
import { createHash } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import type { Bot } from "./bot.ts";
import { type Acervo, type Item, type PromptSalvo, statusValido } from "./store.ts";

/** Mantém cada envio bem abaixo do limite de tamanho do servidor. */
const TAMANHO_DO_LOTE = 1_000_000;

export interface Acao {
  id: string;
  tipo: "mover" | "apagar" | "ideias" | "prompt" | "status";
  item?: number;
  pasta?: string;
  status?: string;
}

interface Resultado {
  id: string;
  erro?: string;
}

interface Resposta {
  geracao: string;
  acoes: Acao[];
}

const resumo = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** Somente o que a página precisa mostrar; caminhos de arquivos ficam no computador. */
function paraSite(i: Item, capa: string | undefined, prompts: PromptSalvo[] = []) {
  const { arquivo: _, ...dados } = i;
  return { ...dados, capa: capa ?? null, prompts };
}

export interface OpcoesDaSincronia {
  url: string;
  segredo: string;
  acervo: Acervo;
  bot: Bot;
  fetch?: typeof fetch;
}

export class Sincronizador {
  readonly endereco: string;
  private opcoes: OpcoesDaSincronia;
  /** Identifica o banco do site; se mudar, a cópia foi zerada e é reenviada. */
  private geracao: string | undefined;
  private itensEnviados = new Map<number, string>();
  private capasEnviadas = new Map<number, string>();
  private ideiasEnviadas = "";
  private resultados: Resultado[] = [];
  private emAndamento = new Set<string>();

  constructor(opcoes: OpcoesDaSincronia) {
    const url = new URL(opcoes.url);
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !local) throw new Error("SITE_URL precisa começar com https://");
    this.endereco = url.origin;
    this.opcoes = opcoes;
  }

  private async enviar(corpo: Record<string, unknown>): Promise<Resposta> {
    const resposta = await (this.opcoes.fetch ?? fetch)(`${this.endereco}/api/sincronizar`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.opcoes.segredo}` },
      body: JSON.stringify(corpo),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (resposta.status === 401) throw new Error("o site recusou o segredo (SITE_SEGREDO_SINCRONIA)");
    if (!resposta.ok) throw new Error(`o site respondeu ${resposta.status}`);
    return (await resposta.json()) as Resposta;
  }

  private esquecerEnvios(): void {
    this.geracao = undefined;
    this.itensEnviados.clear();
    this.capasEnviadas.clear();
    this.ideiasEnviadas = "";
  }

  /** Envia o que mudou e aplica os pedidos. Devolve true se vale sincronizar de novo já. */
  async ciclo(): Promise<boolean> {
    const { acervo } = this.opcoes;
    const completo = this.geracao === undefined;
    const itens = acervo.todos();
    const versoes = acervo.versoesDasCapas();
    const prompts = acervo.promptsPorItem();
    const presentes = new Set(itens.map((i) => i.id));

    const lotes: { dados: object; id: number; marca: string; capa?: string }[][] = [[]];
    let tamanho = 0;
    for (const item of itens) {
      const versao = versoes.get(item.id);
      const dados = paraSite(item, versao, prompts.get(item.id));
      const marca = resumo(dados);
      if (this.itensEnviados.get(item.id) === marca) continue;
      const jpeg = versao && this.capasEnviadas.get(item.id) !== versao ? acervo.capa(item.id) : undefined;
      const entrada = { item: dados, jpeg };
      const bytes = Buffer.byteLength(JSON.stringify(entrada));
      if (lotes.at(-1)!.length && tamanho + bytes > TAMANHO_DO_LOTE) {
        lotes.push([]);
        tamanho = 0;
      }
      lotes.at(-1)!.push({ dados: entrada, id: item.id, marca, capa: versao });
      tamanho += bytes;
    }

    const ideias = acervo.ideiasPorPasta();
    const marcaDasIdeias = resumo(ideias);
    const removidos = [...this.itensEnviados.keys()].filter((id) => !presentes.has(id));
    const resultados = [...this.resultados];

    let resposta: Resposta | undefined;
    for (const [n, lote] of lotes.entries()) {
      const primeiro = n === 0;
      const ultimo = n === lotes.length - 1;
      resposta = await this.enviar({
        todos: primeiro && completo ? [...presentes] : undefined,
        removidos: primeiro ? removidos : [],
        entradas: lote.map((l) => l.dados),
        ideias: primeiro && this.ideiasEnviadas !== marcaDasIdeias ? ideias : undefined,
        // Confirmados só no fim, quando o site já tem os dados novos.
        resultados: ultimo ? resultados : [],
      });
      if (this.geracao !== undefined && resposta.geracao !== this.geracao) {
        this.esquecerEnvios();
        return true;
      }
      for (const l of lote) {
        this.itensEnviados.set(l.id, l.marca);
        if (l.capa) this.capasEnviadas.set(l.id, l.capa);
      }
      if (primeiro) {
        for (const id of removidos) {
          this.itensEnviados.delete(id);
          this.capasEnviadas.delete(id);
        }
        this.ideiasEnviadas = marcaDasIdeias;
      }
    }
    this.geracao = resposta!.geracao;
    this.resultados = this.resultados.filter((r) => !resultados.includes(r));

    let mudou = false;
    for (const acao of resposta!.acoes) {
      if (this.resultados.some((r) => r.id === acao.id) || this.emAndamento.has(acao.id)) continue;
      if (await this.aplicar(acao)) mudou = true;
    }
    return mudou;
  }

  private concluir(id: string, erro?: string): true {
    this.resultados.push(erro ? { id, erro } : { id });
    return true;
  }

  private async aplicar(acao: Acao): Promise<boolean> {
    const { acervo, bot } = this.opcoes;
    const pasta = typeof acao.pasta === "string" ? acao.pasta.trim().slice(0, 40) : "";
    const item = Number.isSafeInteger(acao.item) ? acao.item! : undefined;

    if ((acao.tipo === "mover" && item !== undefined && pasta) || (acao.tipo === "apagar" && item !== undefined)) {
      const mudanca = acao.tipo === "mover" ? await bot.mover(item, pasta) : await bot.apagar(item);
      if (mudanca === "depois") return false;
      // Apagar o que já não existe conta como feito.
      const erro = mudanca === "inexistente" && acao.tipo === "mover" ? `o vídeo #${item} não existe mais` : undefined;
      return this.concluir(acao.id, erro);
    }

    if (acao.tipo === "status" && item !== undefined && statusValido(acao.status)) {
      const mudanca = await bot.marcar(item, acao.status);
      if (mudanca === "depois") return false;
      return this.concluir(acao.id, mudanca === "inexistente" ? `o item #${item} não existe mais` : undefined);
    }

    if (acao.tipo === "prompt" && item !== undefined) {
      if (!acervo.iniciarAcao(acao.id)) {
        return this.concluir(acao.id, `o prompt do #${item} foi interrompido; peça novamente`);
      }
      this.emAndamento.add(acao.id);
      const aceito = bot.criarPrompt([item], "", async (resultado, erro) => {
        this.emAndamento.delete(acao.id);
        this.concluir(acao.id, resultado ? undefined : `prompt do #${item}: ${erro}`);
      });
      if (aceito) return false;
      this.emAndamento.delete(acao.id);
      return this.concluir(acao.id, `o #${item} ainda não pode virar prompt`);
    }

    if (acao.tipo === "ideias" && pasta) {
      // Registrado antes de chamar a IA: o mesmo pedido nunca é cobrado duas vezes.
      if (!acervo.iniciarAcao(acao.id)) {
        return this.concluir(acao.id, `as ideias de ${pasta} foram interrompidas; peça novamente`);
      }
      this.emAndamento.add(acao.id);
      const aceito = bot.ideiasDaPasta(pasta, async (resultado, erro) => {
        this.emAndamento.delete(acao.id);
        this.concluir(acao.id, resultado ? undefined : `ideias de ${pasta}: ${erro}`);
      });
      if (aceito) return false;
      this.emAndamento.delete(acao.id);
      return this.concluir(acao.id, `não há vídeos analisados em ${pasta}`);
    }

    return this.concluir(acao.id, "pedido inválido");
  }

  async iniciar(segundos: number): Promise<never> {
    let falhas = 0;
    for (;;) {
      let agora = false;
      try {
        agora = await this.ciclo();
        falhas = 0;
      } catch (erro) {
        falhas++;
        // Registra a primeira falha e depois só de vez em quando.
        if (falhas === 1 || falhas % 20 === 0) {
          console.warn("Página web sem sincronizar:", (erro as Error).message);
        }
      }
      await esperar(agora ? 1000 : Math.min(300, segundos * Math.max(1, falhas)) * 1000);
    }
  }
}
