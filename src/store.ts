import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { IdeiasDaPasta, PromptCriado } from "./ai.ts";

export type Situacao = "processando" | "pronto" | "pendente";

/** Em que pé está um item que a pessoa pretende realizar. Vazio: sem marcação. */
export const NOMES_DE_STATUS = { quero: "💭 Quero fazer", fazendo: "🚧 Fazendo", feito: "✅ Feito" } as const;
export type Status = "" | keyof typeof NOMES_DE_STATUS;
export const statusValido = (v: unknown): v is Status =>
  v === "" || (typeof v === "string" && Object.hasOwn(NOMES_DE_STATUS, v));

export interface Ideia {
  titulo: string;
  como_fazer: string;
}

export interface Item {
  id: number;
  url: string | null;
  plataforma: string;
  situacao: Situacao;
  titulo: string;
  resumo: string;
  pasta: string;
  tags: string[];
  pontos: string[];
  ideias: Ideia[];
  nota: string;
  base: string;
  arquivo: string;
  status: Status;
  criadoEm: string;
}

export type PromptSalvo = PromptCriado & { criadoEm: string };

const PROMPTS_POR_ITEM = 3;

export type RodadaDeIdeias = IdeiasDaPasta & { criadaEm: string };

const RODADAS_POR_PASTA = 5;

export const PASTA_PENDENTE = "Para revisar";

export const semAcento = (t: string) =>
  t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** Nome seguro para pasta do sistema de arquivos e legível na conversa. */
export function nomeDePasta(bruto: string): string {
  const limpo = bruto
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} &+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .trim();
  return limpo ? limpo[0]!.toUpperCase() + limpo.slice(1) : "Diversos";
}

const COLUNAS_JSON = new Set(["tags", "pontos", "ideias"]);

export class Acervo {
  private db: DatabaseSync;

  constructor(arquivo: string) {
    if (arquivo !== ":memory:") mkdirSync(path.dirname(arquivo), { recursive: true });
    this.db = new DatabaseSync(arquivo);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS itens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT UNIQUE,
        plataforma TEXT NOT NULL,
        situacao TEXT NOT NULL DEFAULT 'processando',
        titulo TEXT NOT NULL DEFAULT '',
        resumo TEXT NOT NULL DEFAULT '',
        pasta TEXT NOT NULL DEFAULT '${PASTA_PENDENTE}',
        tags TEXT NOT NULL DEFAULT '[]',
        pontos TEXT NOT NULL DEFAULT '[]',
        ideias TEXT NOT NULL DEFAULT '[]',
        nota TEXT NOT NULL DEFAULT '',
        base TEXT NOT NULL DEFAULT '',
        arquivo TEXT NOT NULL DEFAULT '',
        criadoEm TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ajustes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS capas (item INTEGER PRIMARY KEY, jpeg TEXT NOT NULL, versao TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ideias_pasta (
        id INTEGER PRIMARY KEY AUTOINCREMENT, pasta TEXT NOT NULL, criadaEm TEXT NOT NULL, dados TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS acoes_iniciadas (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS prompts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL, criadoEm TEXT NOT NULL, dados TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS envios (id INTEGER PRIMARY KEY AUTOINCREMENT, chat INTEGER NOT NULL, texto TEXT NOT NULL);
      UPDATE itens SET situacao = 'pendente' WHERE situacao = 'processando';
    `);
    // Bancos criados antes do status ganham a coluna sem perder nada.
    if (!this.db.prepare("PRAGMA table_info(itens)").all().some((c) => c.name === "status")) {
      this.db.exec("ALTER TABLE itens ADD COLUMN status TEXT NOT NULL DEFAULT ''");
    }
  }

  private linha(r: Record<string, unknown>): Item {
    const item = { ...r } as Record<string, unknown>;
    for (const c of COLUNAS_JSON) item[c] = JSON.parse(item[c] as string);
    return item as unknown as Item;
  }

  criar(dados: { url: string | null; plataforma: string; nota?: string }): Item {
    const r = this.db
      .prepare("INSERT INTO itens (url, plataforma, nota, criadoEm) VALUES (?, ?, ?, ?)")
      .run(dados.url, dados.plataforma, dados.nota ?? "", new Date().toISOString());
    return this.obter(Number(r.lastInsertRowid))!;
  }

  obter(id: number): Item | undefined {
    const r = this.db.prepare("SELECT * FROM itens WHERE id = ?").get(id);
    return r ? this.linha(r) : undefined;
  }

  porUrl(url: string): Item | undefined {
    const r = this.db.prepare("SELECT * FROM itens WHERE url = ?").get(url);
    return r ? this.linha(r) : undefined;
  }

  atualizar(id: number, mudancas: Partial<Omit<Item, "id" | "criadoEm">>): Item {
    const campos = Object.entries(mudancas).filter(([, v]) => v !== undefined);
    if (campos.length) {
      // Os nomes das colunas vêm do tipo Item, nunca do texto do usuário.
      this.db
        .prepare(`UPDATE itens SET ${campos.map(([c]) => `${c} = ?`).join(", ")} WHERE id = ?`)
        .run(
          ...campos.map(([c, v]) => (COLUNAS_JSON.has(c) ? JSON.stringify(v) : (v as string | null))),
          id,
        );
    }
    return this.obter(id)!;
  }

  apagar(id: number): void {
    this.db.prepare("DELETE FROM itens WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM capas WHERE item = ?").run(id);
    this.db.prepare("DELETE FROM prompts WHERE item = ?").run(id);
  }

  salvarPrompt(item: number, prompt: PromptCriado): void {
    this.db
      .prepare("INSERT INTO prompts (item, criadoEm, dados) VALUES (?, ?, ?)")
      .run(item, new Date().toISOString(), JSON.stringify(prompt));
  }

  /** Os prompts mais recentes de cada item, do mais novo para o mais antigo. */
  promptsPorItem(): Map<number, PromptSalvo[]> {
    const porItem = new Map<number, PromptSalvo[]>();
    for (const r of this.db.prepare("SELECT * FROM prompts ORDER BY id DESC").all()) {
      const lista = porItem.get(Number(r.item)) ?? [];
      if (lista.length < PROMPTS_POR_ITEM) {
        lista.push({ ...(JSON.parse(String(r.dados)) as PromptCriado), criadoEm: String(r.criadoEm) });
      }
      porItem.set(Number(r.item), lista);
    }
    return porItem;
  }

  todos(): Item[] {
    return this.db
      .prepare("SELECT * FROM itens ORDER BY id")
      .all()
      .map((r) => this.linha(r));
  }

  salvarCapa(item: number, jpeg: string): void {
    const versao = createHash("sha256").update(jpeg).digest("hex").slice(0, 12);
    this.db
      .prepare("INSERT OR REPLACE INTO capas (item, jpeg, versao) VALUES (?, ?, ?)")
      .run(item, jpeg, versao);
  }

  capa(item: number): string | undefined {
    const r = this.db.prepare("SELECT jpeg FROM capas WHERE item = ?").get(item);
    return r ? String(r.jpeg) : undefined;
  }

  versoesDasCapas(): Map<number, string> {
    return new Map(
      this.db
        .prepare("SELECT item, versao FROM capas")
        .all()
        .map((r) => [Number(r.item), String(r.versao)]),
    );
  }

  salvarIdeias(pasta: string, ideias: IdeiasDaPasta): void {
    this.db
      .prepare("INSERT INTO ideias_pasta (pasta, criadaEm, dados) VALUES (?, ?, ?)")
      .run(pasta, new Date().toISOString(), JSON.stringify(ideias));
  }

  /** As rodadas mais recentes de cada pasta, da mais nova para a mais antiga. */
  ideiasPorPasta(): Record<string, RodadaDeIdeias[]> {
    const porPasta = new Map<string, RodadaDeIdeias[]>();
    for (const r of this.db.prepare("SELECT * FROM ideias_pasta ORDER BY id DESC").all()) {
      const lista = porPasta.get(String(r.pasta)) ?? [];
      if (lista.length < RODADAS_POR_PASTA) {
        lista.push({ ...(JSON.parse(String(r.dados)) as IdeiasDaPasta), criadaEm: String(r.criadaEm) });
      }
      porPasta.set(String(r.pasta), lista);
    }
    return Object.fromEntries(porPasta);
  }

  /** Guarda uma resposta até que a entrega seja confirmada. */
  guardarEnvio(chat: number, texto: string): void {
    this.db.prepare("INSERT INTO envios (chat, texto) VALUES (?, ?)").run(chat, texto);
  }

  proximoEnvio(): { id: number; chat: number; texto: string } | undefined {
    const r = this.db.prepare("SELECT * FROM envios ORDER BY id LIMIT 1").get();
    return r ? { id: Number(r.id), chat: Number(r.chat), texto: String(r.texto) } : undefined;
  }

  concluirEnvio(id: number): void {
    this.db.prepare("DELETE FROM envios WHERE id = ?").run(id);
  }

  /** Devolve false se a ação pedida pelo site já tinha sido iniciada antes. */
  iniciarAcao(id: string): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO acoes_iniciadas VALUES (?)").run(id).changes > 0;
  }

  pastas(): { nome: string; total: number }[] {
    return this.db
      .prepare("SELECT pasta AS nome, COUNT(*) AS total FROM itens GROUP BY pasta")
      .all()
      .map((r) => ({ nome: String(r.nome), total: Number(r.total) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }

  /** Evita pastas duplicadas que só diferem por acento ou maiúsculas. */
  pastaCanonica(nome: string): string {
    const limpo = nomeDePasta(nome);
    return this.pastas().find((p) => semAcento(p.nome) === semAcento(limpo))?.nome ?? limpo;
  }

  daPasta(pasta: string): Item[] {
    return this.db
      .prepare("SELECT * FROM itens WHERE pasta = ? ORDER BY id DESC")
      .all(pasta)
      .map((r) => this.linha(r));
  }

  buscar(termo: string): Item[] {
    const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
    if (!palavras.length) return [];
    return this.db
      .prepare("SELECT * FROM itens ORDER BY id DESC")
      .all()
      .map((r) => this.linha(r))
      .filter((i) => {
        const texto = semAcento(
          [i.titulo, i.resumo, i.pasta, i.nota, ...i.tags, ...i.pontos].join(" "),
        );
        return palavras.every((p) => texto.includes(p));
      });
  }

  ajuste(chave: string): string | undefined {
    const r = this.db.prepare("SELECT valor FROM ajustes WHERE chave = ?").get(chave);
    return r ? String(r.valor) : undefined;
  }

  ajustar(chave: string, valor: string): void {
    this.db
      .prepare("INSERT INTO ajustes VALUES (?, ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor")
      .run(chave, valor);
  }

  fechar(): void {
    this.db.close();
  }
}
