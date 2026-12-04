import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IdeiasDaPasta, PromptCriado } from "./ai.ts";
import { type Item, NOMES_DE_STATUS, nomeDePasta, semAcento } from "./store.ts";

const fatia = (t: string) =>
  semAcento(t).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "video";

export function textoDaFicha(i: Item): string {
  const lista = (titulo: string, linhas: string[]) =>
    linhas.length ? ["", `## ${titulo}`, "", ...linhas] : [];
  return [
    `# ${i.titulo || `Item ${i.id}`}`,
    "",
    `- Número no acervo: #${i.id}`,
    `- Origem: ${i.plataforma}`,
    ...(i.status ? [`- Status: ${NOMES_DE_STATUS[i.status]}`] : []),
    ...(i.url ? [`- Link: ${i.url}`] : []),
    `- Salvo em: ${i.criadoEm.slice(0, 10)}`,
    ...(i.tags.length ? [`- Tags: ${i.tags.join(", ")}`] : []),
    ...(i.base ? [`- Analisado a partir de: ${i.base}`] : []),
    ...(i.nota ? ["", `> ${i.nota}`] : []),
    ...(i.resumo ? ["", i.resumo] : []),
    ...lista("Pontos principais", i.pontos.map((p) => `- ${p}`)),
    ...lista("Ideias de uso", i.ideias.map((x) => `- **${x.titulo}**: ${x.como_fazer}`)),
    "",
  ].join("\n");
}

/** Espelha o acervo em pastas com um arquivo Markdown por vídeo. */
export class Pastas {
  private raiz: string;

  constructor(raiz: string) {
    this.raiz = raiz;
  }

  /** Grava a ficha e devolve o caminho relativo, apagando a versão anterior. */
  async gravar(item: Item): Promise<string> {
    const relativo = path.join(nomeDePasta(item.pasta), `${item.id}-${fatia(item.titulo)}.md`);
    if (item.arquivo && item.arquivo !== relativo) await this.remover(item.arquivo);
    await mkdir(path.dirname(path.join(this.raiz, relativo)), { recursive: true });
    await writeFile(path.join(this.raiz, relativo), textoDaFicha(item));
    return relativo;
  }

  async remover(relativo: string): Promise<void> {
    if (!relativo) return;
    await rm(path.join(this.raiz, relativo), { force: true });
  }

  /** Acrescenta um prompt ao arquivo _prompts.md da pasta do item. */
  async gravarPrompt(item: Item, prompt: PromptCriado): Promise<void> {
    const diretorio = path.join(this.raiz, nomeDePasta(item.pasta));
    await mkdir(diretorio, { recursive: true });
    const texto = `## #${item.id} ${prompt.titulo} (${new Date().toISOString().slice(0, 10)})\n\n${prompt.prompt}\n\n`;
    await writeFile(path.join(diretorio, "_prompts.md"), texto, { flag: "a" });
  }

  /** Acrescenta uma rodada de ideias ao arquivo _ideias.md da pasta. */
  async gravarIdeias(pasta: string, ideias: IdeiasDaPasta): Promise<void> {
    const diretorio = path.join(this.raiz, nomeDePasta(pasta));
    await mkdir(diretorio, { recursive: true });
    const texto = [
      `## ${new Date().toISOString().slice(0, 10)}`,
      "",
      ideias.visao_geral,
      "",
      ...ideias.ideias.map(
        (x) =>
          `- **${x.titulo}**: ${x.como_fazer}${x.baseada_em.length ? ` (vídeos ${x.baseada_em.map((n) => `#${n}`).join(", ")})` : ""}`,
      ),
      "",
      `**Próximo passo:** ${ideias.proximo_passo}`,
      "",
      "",
    ].join("\n");
    await writeFile(path.join(diretorio, "_ideias.md"), texto, { flag: "a" });
  }
}
