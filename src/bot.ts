import { explicarErroDaIA, type IdeiasDaPasta, type Inteligencia, type PromptCriado, tipoDe } from "./ai.ts";
import type { Pastas } from "./export.ts";
import { extrairLinks, type Link } from "./links.ts";
import { type Acervo, type Item, NOMES_DE_STATUS, PASTA_PENDENTE, semAcento, type Status } from "./store.ts";
import { type Material, materialVazio } from "./video.ts";

/** Divide um texto longo entre linhas. */
function emBlocos(texto: string, limite = 3500): string[] {
  const blocos: string[] = [];
  let resto = texto.trim();
  while (resto.length > limite) {
    let corte = resto.lastIndexOf("\n", limite);
    if (corte < limite / 2) corte = limite;
    blocos.push(resto.slice(0, corte));
    resto = resto.slice(corte).replace(/^\n+/, "");
  }
  if (resto) blocos.push(resto);
  return blocos;
}

export type Responder = (texto: string) => Promise<void>;

export interface Dependencias {
  acervo: Acervo;
  pastas: Pastas;
  ia: Inteligencia;
  lerLink: (link: Link) => Promise<Material>;
  /** Troca links de compartilhamento pelo endereço real do vídeo. */
  resolverLink?: (link: Link) => Promise<Link>;
}

/** Preenche o material com um vídeo enviado direto na conversa. */
export type LeitorDeArquivo = () => Promise<Material>;

export const AJUDA = `*Seu acervo de ideias*

*Guardar*
• link de vídeo: YouTube, Instagram, TikTok ou Facebook
• link de produto: Shopee, Mercado Livre, Amazon ou AliExpress
• uma foto ou print
• *ideia* seguido do texto da sua ideia
Pode escrever uma anotação junto do link ou da foto.

*Consultar*
*pergunta o que salvei sobre café?*: responde usando o seu acervo

*Tornar real*
*prompt 3*: escreve um prompt para tirar o #3 do papel
*prompt 3 7*: junta vários itens num só prompt
*prompt 3 respostas*: melhora o último prompt com o que você contar

*Acompanhar*
*quero 3*, *fazendo 3*, *feito 3*: marca o andamento (*desmarcar 3* tira)
*status*: mostra o que está marcado

*Organizar*
*pastas*: lista as pastas
*ver Receitas*: itens da pasta
*abrir 3*: ficha completa
*ideias Receitas*: novas ideias juntando a pasta
*buscar bolo*: procura no acervo
*mover 3 Marketing*: troca de pasta
*apagar 3*: remove do acervo
*descrever 3 texto*: complementa um item
*tentar 3*: analisa de novo
*perfil texto*: conte quem você é para eu ajustar as ideias

Se um link não abrir, mande um print (ou o arquivo do vídeo, até 20 MB) com a legenda *#3*.`;

const MAXIMO_NA_LISTA = 20;

const TITULO_DAS_IDEIAS = {
  video: "Como usar",
  produto: "Como aproveitar",
  imagem: "Como aproveitar",
  ideia: "Primeiros passos",
};

export function cartao(i: Item): string {
  return [
    `*#${i.id} ${i.titulo}*`,
    `📁 ${i.pasta}${i.status ? ` · ${NOMES_DE_STATUS[i.status]}` : ""}`,
    "",
    i.resumo,
    ...(i.pontos.length ? ["", "*Pontos principais*", ...i.pontos.map((p) => `• ${p}`)] : []),
    ...(i.ideias.length
      ? ["", `*${TITULO_DAS_IDEIAS[tipoDe(i.plataforma)]}*`, ...i.ideias.map((x, n) => `${n + 1}. *${x.titulo}*: ${x.como_fazer}`)]
      : []),
    ...(i.nota ? ["", `📝 ${i.nota}`] : []),
    ...(i.url ? ["", i.url] : []),
    ...(i.base ? ["", `_Analisei: ${i.base}_`] : []),
    ...(tipoDe(i.plataforma) === "ideia"
      ? ["", `Para tirar do papel, mande *prompt ${i.id}*. Para acompanhar: *fazendo ${i.id}* ou *feito ${i.id}*.`]
      : []),
  ].join("\n");
}

function descreverBase(m: Material, nota: string, plataforma: string): string {
  const produto = tipoDe(plataforma) === "produto";
  return [
    m.quadros.length ? (tipoDe(plataforma) === "imagem" ? "imagem" : "imagens") : "",
    m.fala ? `fala (${m.origemDaFala})` : "",
    m.legenda ? (produto ? "página da loja" : "descrição") : "",
    !m.quadros.length && !m.fala && !m.legenda && m.tituloOriginal ? (produto ? "nome no link" : "título") : "",
    nota ? "sua anotação" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** "depois": o vídeo está em análise e a mudança deve ser tentada novamente. */
export type Mudanca = "feita" | "inexistente" | "depois";

export class Bot {
  private d: Dependencias;
  private fila: Promise<void> = Promise.resolve();

  constructor(dependencias: Dependencias) {
    this.d = dependencias;
  }

  /** Resolve quando não houver mais nada em análise. */
  aguardar(): Promise<void> {
    return this.fila;
  }

  private enfileirar(responder: Responder, tarefa: () => Promise<void>): void {
    this.fila = this.fila.then(tarefa).catch(async (erro) => {
      console.error("Falha na tarefa:", erro);
      await responder("Algo deu errado ao processar. Veja o terminal do bot.").catch(() => {});
    });
  }

  async mover(id: number, destino: string): Promise<Mudanca> {
    const { acervo, pastas } = this.d;
    const item = acervo.obter(id);
    if (!item) return "inexistente";
    if (item.situacao === "processando") return "depois";
    const pasta = this.acharPasta(destino) ?? acervo.pastaCanonica(destino);
    const movido = acervo.atualizar(id, { pasta });
    acervo.atualizar(id, { arquivo: await pastas.gravar(movido) });
    return "feita";
  }

  async marcar(id: number, status: Status): Promise<Mudanca> {
    const { acervo, pastas } = this.d;
    const item = acervo.obter(id);
    if (!item) return "inexistente";
    if (item.situacao === "processando") return "depois";
    const marcado = acervo.atualizar(id, { status });
    if (marcado.arquivo) acervo.atualizar(id, { arquivo: await pastas.gravar(marcado) });
    return "feita";
  }

  async apagar(id: number): Promise<Mudanca> {
    const { acervo, pastas } = this.d;
    const item = acervo.obter(id);
    if (!item) return "inexistente";
    if (item.situacao === "processando") return "depois";
    await pastas.remover(item.arquivo);
    acervo.apagar(id);
    return "feita";
  }

  /**
   * Coloca na fila uma rodada de ideias para a pasta.
   * Devolve false, sem chamar a IA, se não houver vídeos analisados nela.
   */
  ideiasDaPasta(
    pasta: string,
    aoTerminar: (resultado: IdeiasDaPasta | undefined, erro?: string) => Promise<void>,
  ): boolean {
    const { acervo, ia, pastas } = this.d;
    const itens = acervo.daPasta(pasta).filter((i) => i.situacao === "pronto").slice(0, 50);
    if (!itens.length) return false;
    this.fila = this.fila.then(async () => {
      let resultado: IdeiasDaPasta | undefined;
      let falha: string | undefined;
      try {
        resultado = await ia.ideiasDaPasta(pasta, itens, acervo.ajuste("perfil"));
        acervo.salvarIdeias(pasta, resultado);
        await pastas.gravarIdeias(pasta, resultado);
      } catch (erro) {
        console.error("Falha ao gerar ideias:", erro);
        falha = explicarErroDaIA(erro);
      }
      await aoTerminar(resultado, falha).catch((erro) => console.error("Falha ao avisar:", erro));
    });
    return true;
  }

  /** Coloca na fila uma pergunta sobre o acervo. Devolve false se não houver o que consultar. */
  perguntar(pergunta: string, responder: Responder): boolean {
    const { acervo, ia } = this.d;
    if (!acervo.todos().some((i) => i.situacao === "pronto")) return false;
    this.enfileirar(responder, async () => {
      const itens = acervo.todos().filter((i) => i.situacao === "pronto");
      try {
        const r = await ia.perguntar(pergunta, itens, acervo.ajuste("perfil"));
        // Só entram na lista números que existem de verdade no acervo.
        const usados = [...new Set(r.itens)]
          .map((id) => acervo.obter(id))
          .filter((i): i is Item => Boolean(i))
          .slice(0, 8);
        await responder(
          [
            r.resposta,
            ...(usados.length
              ? ["", "*Do seu acervo*", ...usados.map((i) => `#${i.id} ${i.titulo}`), "", "Mande *abrir* e o número."]
              : []),
          ].join("\n"),
        );
      } catch (erro) {
        console.error("Falha ao responder pergunta:", erro);
        await responder(`⚠️ Não consegui responder: ${explicarErroDaIA(erro)}.`);
      }
    });
    return true;
  }

  /**
   * Coloca na fila a escrita de um prompt a partir de um ou mais itens analisados.
   * Devolve false, sem chamar a IA, se algum deles não puder ser usado.
   */
  criarPrompt(
    ids: number[],
    detalhes: string,
    aoTerminar: (resultado: PromptCriado | undefined, erro?: string) => Promise<void>,
  ): boolean {
    const { acervo, ia, pastas } = this.d;
    const itens = ids.map((id) => acervo.obter(id)).filter((i): i is Item => i?.situacao === "pronto");
    if (!ids.length || itens.length !== ids.length) return false;
    this.fila = this.fila.then(async () => {
      let resultado: PromptCriado | undefined;
      let falha: string | undefined;
      try {
        resultado = await ia.criarPrompt({
          itens,
          detalhes: detalhes || undefined,
          perfil: acervo.ajuste("perfil"),
          // Com respostas novas, a versão anterior é melhorada em vez de recomeçar.
          anterior: detalhes ? acervo.promptsPorItem().get(ids[0]!)?.[0]?.prompt : undefined,
        });
        acervo.salvarPrompt(ids[0]!, resultado);
        await pastas.gravarPrompt(itens[0]!, resultado);
      } catch (erro) {
        console.error("Falha ao criar prompt:", erro);
        resultado = undefined;
        falha = explicarErroDaIA(erro);
      }
      await aoTerminar(resultado, falha).catch((erro) => console.error("Falha ao avisar:", erro));
    });
    return true;
  }

  async texto(mensagem: string, responder: Responder): Promise<void> {
    const limpo = mensagem.trim();
    const [primeira = "", ...resto] = limpo.split(/\s+/);
    const comando = semAcento(primeira).replace(/^[/!]/, "");
    const argumento = resto.join(" ");
    const { acervo } = this.d;

    // Nestes comandos, um link no meio do texto faz parte do texto.
    if (!["descrever", "perfil", "ideia", "anotar", "prompt", "pergunta", "perguntar"].includes(comando)) {
      const { links, nota } = extrairLinks(limpo);
      if (links.length) {
        for (const link of links) await this.salvar(link, nota, responder);
        return;
      }
    }

    // Texto que não é comando fica sem resposta aqui; quem chama decide o que dizer.
    switch (comando) {
      case "ajuda":
      case "menu":
        if (!argumento) await responder(AJUDA);
        return;
      case "pastas":
      case "categorias": {
        if (argumento) return;
        const lista = acervo.pastas();
        await responder(
          lista.length
            ? ["*Suas pastas*", ...lista.map((p, n) => `${n + 1}. ${p.nome} (${p.total})`), "", "Mande *ver 1* ou *ideias 1*."].join("\n")
            : "O acervo está vazio. Mande o primeiro link.",
        );
        return;
      }
      case "ver":
      case "ideias": {
        if (!argumento) return;
        const pasta = this.acharPasta(argumento);
        if (!pasta) {
          await responder(`Não achei a pasta "${argumento}". Mande *pastas* para ver a lista.`);
          return;
        }
        if (comando === "ver") await this.listar(`📁 *${pasta}*`, acervo.daPasta(pasta), responder);
        else await this.ideias(pasta, responder);
        return;
      }
      case "buscar": {
        if (!argumento) return;
        const achados = acervo.buscar(argumento);
        if (achados.length) await this.listar(`*Busca: ${argumento}*`, achados, responder);
        else await responder(`Nada encontrado para "${argumento}".`);
        return;
      }
      case "ideia":
      case "anotar": {
        const ideia = limpo.slice(primeira.length).trim();
        if (!ideia) {
          await responder("Escreva a ideia depois do comando. Exemplo: *ideia vender kits de café para presente*");
          return;
        }
        const item = acervo.criar({ url: null, plataforma: "ideia", nota: ideia.slice(0, 4000) });
        acervo.atualizar(item.id, { status: "quero" });
        await this.reanalisar(item, responder);
        return;
      }
      case "status": {
        if (argumento) return;
        const todos = acervo.todos().reverse();
        const grupos = (["fazendo", "quero", "feito"] as const).flatMap((s) => {
          const itens = todos.filter((i) => i.status === s);
          if (!itens.length) return [];
          const sobra = itens.length - MAXIMO_NA_LISTA;
          return [
            "",
            `*${NOMES_DE_STATUS[s]}* (${itens.length})`,
            ...itens.slice(0, MAXIMO_NA_LISTA).map((i) => `#${i.id} ${i.titulo || i.nota.slice(0, 60)}`),
            ...(sobra > 0 ? [`…e mais ${sobra}.`] : []),
          ];
        });
        await responder(
          grupos.length
            ? ["*Andamento*", ...grupos].join("\n")
            : "Nada marcado ainda. Use *quero 3*, *fazendo 3* ou *feito 3*, com o número do item.",
        );
        return;
      }
      case "quero":
      case "fazendo":
      case "feito":
      case "desmarcar": {
        // Só vale com números, para não agir sobre uma frase comum.
        const alvos = comando === "quero" && semAcento(resto[0] ?? "") === "fazer" ? resto.slice(1) : resto;
        if (!alvos.length || !alvos.every((a) => /^#?\d+,?$/.test(a))) return;
        const status: Status = comando === "desmarcar" ? "" : comando;
        const linhas: string[] = [];
        for (const id of new Set(alvos.slice(0, 20).map((a) => Number(a.replace(/\D/g, ""))))) {
          const mudanca = await this.marcar(id, status);
          linhas.push(
            mudanca === "inexistente"
              ? `Não existe o item #${id}.`
              : mudanca === "depois"
                ? `Ainda estou analisando o #${id}. Tente quando eu terminar.`
                : `#${id} ${status ? NOMES_DE_STATUS[status] : "sem marcação"}: ${acervo.obter(id)!.titulo}`,
          );
        }
        await responder(linhas.join("\n"));
        return;
      }
      case "prompt": {
        const partes = [...resto];
        const ids: number[] = [];
        while (ids.length < 5 && /^#?\d+,?$/.test(partes[0] ?? "")) {
          ids.push(Number(partes.shift()!.replace(/\D/g, "")));
        }
        if (!ids.length) {
          await responder("Diga o número do item. Exemplo: *prompt 3*");
          return;
        }
        const ruim = ids.find((id) => acervo.obter(id)?.situacao !== "pronto");
        if (ruim !== undefined) {
          const item = acervo.obter(ruim);
          await responder(item ? this.avisoPendente(item) : `Não existe o item #${ruim}.`);
          return;
        }
        await this.prompt([...new Set(ids)], partes.join(" "), responder);
        return;
      }
      case "pergunta":
      case "perguntar": {
        const pergunta = limpo.slice(primeira.length).trim().slice(0, 1000);
        if (!pergunta) {
          await responder("Escreva a pergunta depois do comando. Exemplo: *pergunta o que salvei sobre café?*");
          return;
        }
        if (!acervo.todos().some((i) => i.situacao === "pronto")) {
          await responder("O acervo ainda não tem itens analisados.");
          return;
        }
        await responder("🔎 Consultando o acervo...");
        this.perguntar(pergunta, responder);
        return;
      }
      case "perfil": {
        if (argumento) {
          acervo.ajustar("perfil", argumento.slice(0, 1000));
          await responder("Perfil salvo. As próximas ideias vão levar isso em conta.");
        } else {
          const atual = acervo.ajuste("perfil");
          await responder(
            atual ? `Seu perfil: ${atual}` : "Sem perfil ainda. Exemplo: *perfil sou confeiteira e quero ideias para vender mais*",
          );
        }
        return;
      }
      case "abrir":
      case "apagar":
      case "tentar":
      case "mover":
      case "descrever": {
        // Exige um número logo após o comando, para não agir sobre uma frase comum.
        const numero = resto[0]?.match(/^#?(\d+)$/)?.[1];
        const complemento = resto.slice(1).join(" ");
        const pedeTexto = comando === "mover" || comando === "descrever";
        if (!numero || pedeTexto !== Boolean(complemento)) return;
        const item = acervo.obter(Number(numero));
        if (!item) {
          await responder(`Não existe o item #${numero}.`);
          return;
        }
        if (comando === "abrir") {
          await responder(item.situacao === "pronto" ? cartao(item) : this.avisoPendente(item));
          return;
        }
        if (item.situacao === "processando") {
          await responder(`Ainda estou analisando o #${item.id}. Tente quando eu terminar.`);
          return;
        }
        if (comando === "apagar") {
          await this.apagar(item.id);
          await responder(`#${item.id} removido do acervo.`);
          return;
        }
        if (comando === "mover") {
          await this.mover(item.id, complemento);
          await responder(`#${item.id} agora está em 📁 ${acervo.obter(item.id)!.pasta}.`);
          return;
        }
        if (comando === "descrever") {
          const nota = [item.nota, complemento].filter(Boolean).join(" | ");
          await this.reanalisar(acervo.atualizar(item.id, { nota }), responder);
          return;
        }
        if (!item.url && item.plataforma !== "ideia") {
          await responder(`O #${item.id} não tem link. Envie o arquivo de novo com a legenda *#${item.id}*.`);
          return;
        }
        await this.reanalisar(item, responder);
        return;
      }
    }
  }

  async video(legenda: string, ler: LeitorDeArquivo, responder: Responder): Promise<void> {
    await this.anexo("vídeo", legenda, ler, responder);
  }

  async imagem(legenda: string, ler: LeitorDeArquivo, responder: Responder): Promise<void> {
    await this.anexo("imagem", legenda, ler, responder);
  }

  private async anexo(
    especie: "vídeo" | "imagem",
    legenda: string,
    ler: LeitorDeArquivo,
    responder: Responder,
  ): Promise<void> {
    const { acervo } = this.d;
    const { links, nota: textoSemLinks } = extrairLinks(legenda);
    const numero = textoSemLinks.match(/#(\d+)/)?.[1];
    const nota = textoSemLinks.replace(/#\d+/, "").trim();

    let item: Item | undefined;
    if (numero) {
      item = acervo.obter(Number(numero));
      if (!item) {
        await responder(`Não existe o item #${numero}.`);
        return;
      }
    } else if (links[0]) {
      item = acervo.porUrl(links[0].url);
    }
    if (item?.situacao === "processando") {
      await responder(`Ainda estou analisando o #${item.id}. Envie o arquivo depois que eu terminar.`);
      return;
    }
    const origem = links[0]?.plataforma ?? (especie === "imagem" ? "foto" : "telegram");
    item ??= acervo.criar({ url: links[0]?.url ?? null, plataforma: origem });
    const notas = [item.nota, nota].filter(Boolean).join(" | ");
    item = acervo.atualizar(item.id, { nota: notas, situacao: "processando" });

    await responder(`${especie === "imagem" ? "🖼️ Recebi a imagem" : "🎬 Recebi o vídeo"} (#${item.id}). Analisando...`);
    this.analisar(item.id, ler, responder);
  }

  private async salvar(original: Link, nota: string, responder: Responder): Promise<void> {
    const { acervo } = this.d;
    const link = this.d.resolverLink ? await this.d.resolverLink(original) : original;
    let item = acervo.porUrl(link.url);
    if (item?.situacao === "processando") {
      await responder(`Esse link já está em análise (#${item.id}).`);
      return;
    }
    if (item?.situacao === "pronto") {
      await responder(`Esse link já está no acervo.\n\n${cartao(item)}`);
      return;
    }
    if (item) {
      if (nota) item = acervo.atualizar(item.id, { nota: [item.nota, nota].filter(Boolean).join(" | ") });
    } else {
      item = acervo.criar({ url: link.url, plataforma: link.plataforma, nota });
    }
    await this.reanalisar(item, responder);
  }

  private async reanalisar(item: Item, responder: Responder): Promise<void> {
    this.d.acervo.atualizar(item.id, { situacao: "processando" });
    await responder(`🔎 Salvei o #${item.id}. Analisando...`);
    this.analisar(
      item.id,
      async () => {
        const material = item.url
          ? await this.d.lerLink({ url: item.url, plataforma: item.plataforma as Link["plataforma"] })
          : materialVazio();
        // Se nada novo puder ser lido, parte da análise anterior para não perdê-la.
        if (item.resumo && !material.quadros.length && !material.fala && !material.legenda) {
          material.legenda = [item.resumo, ...item.pontos].join("\n");
        }
        return material;
      },
      responder,
    );
  }

  private analisar(id: number, ler: LeitorDeArquivo, responder: Responder): void {
    const { acervo, ia, pastas } = this.d;
    this.enfileirar(responder, async () => {
      // Se a análise falhar, um vídeo que já estava pronto continua pronto.
      const falhar = async (motivo: string) => {
        const atual = acervo.obter(id)!;
        acervo.atualizar(id, { situacao: atual.resumo ? "pronto" : "pendente" });
        if (!atual.resumo) {
          const pendente = acervo.obter(id)!;
          acervo.atualizar(id, { arquivo: await pastas.gravar(pendente) });
        }
        await responder(`⚠️ #${id}: ${motivo}.\n\n${this.avisoPendente(acervo.obter(id)!)}`);
      };

      try {
        const material = await ler();
        const item = acervo.obter(id);
        if (!item) return;
        if (material.capa) acervo.salvarCapa(id, material.capa);
        const temConteudo =
          material.quadros.length || material.fala || material.legenda || material.tituloOriginal || item.nota;
        if (!temConteudo) {
          await falhar(material.avisos[0] ?? "não consegui ler nada desse link");
          return;
        }

        const analise = await ia.analisar({
          material,
          url: item.url ?? undefined,
          plataforma: item.plataforma,
          nota: item.nota || undefined,
          perfil: acervo.ajuste("perfil"),
          pastas: acervo.pastas().map((p) => p.nome).filter((p) => p !== PASTA_PENDENTE),
        });

        // Uma pasta escolhida antes (ou à mão) é mantida.
        const pasta = item.pasta === PASTA_PENDENTE ? acervo.pastaCanonica(analise.categoria) : item.pasta;
        const pronto = acervo.atualizar(id, {
          situacao: "pronto",
          titulo: analise.titulo,
          resumo: analise.resumo,
          pasta,
          tags: analise.tags,
          pontos: analise.pontos_principais,
          ideias: analise.ideias,
          base: descreverBase(material, item.nota, item.plataforma),
        });
        acervo.atualizar(id, { arquivo: await pastas.gravar(pronto) });

        const total = acervo.daPasta(pasta).length;
        await responder(
          [
            cartao(pronto),
            ...(material.avisos.length ? ["", `⚠️ ${material.avisos.join("; ")}.`] : []),
            ...(tipoDe(pronto.plataforma) === "produto" && !material.legenda && !material.quadros.length
              ? [`Para completar com preço e detalhes, mande um print com a legenda *#${id}*.`]
              : []),
            ...(total >= 3 ? ["", `Você já tem ${total} itens em ${pasta}. Mande *ideias ${pasta}*.`] : []),
          ].join("\n"),
        );
      } catch (erro) {
        console.error(`Falha ao analisar #${id}:`, erro);
        if (acervo.obter(id)) await falhar(explicarErroDaIA(erro));
      }
    });
  }

  private avisoPendente(item: Item): string {
    if (item.situacao === "processando") return `Ainda estou analisando o #${item.id}.`;
    if (item.situacao === "pronto") return "A análise anterior foi mantida.";
    const tipo = tipoDe(item.plataforma);
    if (tipo === "ideia") return `A ideia continua guardada como #${item.id}. Mande *tentar ${item.id}*.`;
    return [
      `O item continua salvo como #${item.id}. Você pode:`,
      ...(item.url ? [`• *tentar ${item.id}*`] : []),
      `• *descrever ${item.id}* e contar ${tipo === "video" ? "o que o vídeo mostra" : "o que é, com preço se quiser"}`,
      tipo === "video"
        ? `• enviar o arquivo do vídeo com a legenda *#${item.id}*`
        : `• enviar um print com a legenda *#${item.id}*`,
    ].join("\n");
  }

  private async prompt(ids: number[], detalhes: string, responder: Responder): Promise<void> {
    await responder("🧠 Escrevendo o prompt...");
    this.criarPrompt(ids, detalhes, async (resultado, erro) => {
      if (!resultado) {
        await responder(`⚠️ Não consegui escrever o prompt: ${erro}.`);
        return;
      }
      await responder(`🧠 *${resultado.titulo}*\nToque no bloco abaixo para copiar e cole no seu assistente de IA.`);
      // Blocos separados para o texto ser copiado sem formatação e caber nas mensagens.
      for (const bloco of emBlocos(resultado.prompt.replaceAll("```", "'''"))) {
        await responder(`\`\`\`\n${bloco}\n\`\`\``);
      }
      if (resultado.perguntas.length) {
        await responder(
          [
            "*Para deixar melhor*",
            ...resultado.perguntas.map((p, n) => `${n + 1}. ${p}`),
            "",
            `Responda assim: *prompt ${ids.join(" ")}* e suas respostas.`,
          ].join("\n"),
        );
      }
    });
  }

  private acharPasta(texto: string): string | undefined {
    const lista = this.d.acervo.pastas();
    if (/^\d+$/.test(texto)) return lista[Number(texto) - 1]?.nome;
    const alvo = semAcento(texto);
    const exata = lista.find((p) => semAcento(p.nome) === alvo);
    if (exata) return exata.nome;
    const parciais = lista.filter((p) => semAcento(p.nome).startsWith(alvo));
    return parciais.length === 1 ? parciais[0]!.nome : undefined;
  }

  private async listar(cabecalho: string, itens: Item[], responder: Responder): Promise<void> {
    const linhas = itens
      .slice(0, MAXIMO_NA_LISTA)
      .map((i) => `#${i.id} ${i.titulo || `(sem análise) ${i.url ?? ""}`}`);
    const sobra = itens.length - linhas.length;
    await responder(
      [cabecalho, "", ...linhas, ...(sobra > 0 ? [`…e mais ${sobra}.`] : []), "", "Mande *abrir* e o número."].join("\n"),
    );
  }

  private async ideias(pasta: string, responder: Responder): Promise<void> {
    if (!this.d.acervo.daPasta(pasta).some((i) => i.situacao === "pronto")) {
      await responder(`Ainda não há itens analisados em ${pasta}.`);
      return;
    }
    await responder(`💡 Pensando em ideias para ${pasta}...`);
    this.ideiasDaPasta(pasta, async (resultado, erro) => {
      if (!resultado) {
        await responder(`⚠️ Não consegui gerar ideias: ${erro}.`);
        return;
      }
      await responder(
        [
          `💡 *Ideias para ${pasta}*`,
          "",
          resultado.visao_geral,
          "",
          ...resultado.ideias.map(
            (x, n) =>
              `${n + 1}. *${x.titulo}*: ${x.como_fazer}${x.baseada_em.length ? ` (${x.baseada_em.map((v) => `#${v}`).join(", ")})` : ""}`,
          ),
          "",
          `*Próximo passo:* ${resultado.proximo_passo}`,
        ].join("\n"),
      );
    });
  }
}
