# Acervo de ideias no Telegram

Você manda ao seu bot no Telegram um link de vídeo (YouTube, Instagram, TikTok ou Facebook), um link de produto (Shopee, Mercado Livre, Amazon ou AliExpress), uma foto ou uma ideia escrita. Ele escolhe uma pasta, resume e sugere formas de usar. Depois você pode pedir ideias juntando tudo que há numa pasta, ou um prompt pronto para tirar uma ideia do papel.

## Como funciona

1. O **yt-dlp** baixa a descrição, as legendas e o vídeo.
2. O **ffmpeg** separa algumas imagens. Sem legendas, o **Whisper** identifica o idioma e transcreve a fala no seu computador; o resultado sai sempre em português.
3. O **Claude** recebe imagens, fala, descrição e sua anotação, e devolve título, resumo, pasta, tags e 3 ideias.
4. Tudo fica em `dados/acervo.db` e em pastas legíveis: `dados/acervo/<Pasta>/<vídeo>.md`, com as ideias da pasta em `_ideias.md`.

O vídeo baixado é apagado depois da análise.

## Instalação

1. Instale o **Node.js 22.18 ou mais novo** (versão LTS em https://nodejs.org).
2. No Terminal, entre na pasta `acervo-bot` e rode:

```bash
npm install
```

```bash
sh scripts/instalar-ytdlp.sh
```

```bash
cp -n .env.example .env
```

3. No Telegram, abra o **@BotFather** (o oficial, com selo de verificação), mande `/newbot`, escolha um nome e um usuário terminado em `bot`. Ele responde com um **token**.
4. Crie uma chave da API em https://platform.claude.com.
5. No arquivo `.env`, preencha `TELEGRAM_BOT_TOKEN=` e `ANTHROPIC_API_KEY=`. No Mac, `open -e .env` abre o arquivo (arquivos com ponto ficam escondidos no Finder).
6. Inicie:

```bash
npm start
```

7. O Terminal mostra um link `https://t.me/...?start=...`. Abra-o no Telegram e toque em **Iniciar**. Isso vincula o bot a você; qualquer outra pessoa que o encontrar fica sem resposta.
8. Mande um link ao bot. No celular, use **Compartilhar > Telegram** no app do vídeo e escolha o seu bot.

O bot só responde enquanto o computador estiver ligado e o `npm start` rodando. O que você mandar com ele desligado é processado quando voltar, desde que em até 24 horas (prazo em que o Telegram guarda as mensagens). Se a internet cair na hora de responder, a resposta fica guardada e é enviada quando a conexão voltar.

Para trocar o dono, preencha `TELEGRAM_USUARIOS` no `.env` com o id numérico novo (o id aparece no Terminal no momento do vínculo).

Se o Node.js estiver só na pasta `.node` do projeto, ligue o bot com `sh scripts/iniciar.sh` no lugar de `npm start`.

## Comandos

| Mensagem | O que faz |
|---|---|
| um link de vídeo ou produto (com ou sem anotação) | salva e analisa |
| `ideia vender kits de café` | guarda e organiza a ideia |
| uma foto ou print (legenda opcional) | salva e analisa a imagem |
| `prompt 3` ou `prompt 3 7` | escreve um prompt para realizar a ideia, juntando os itens |
| `prompt 3 tenho R$ 500` | refaz o prompt com as suas respostas ou detalhes |
| `pastas` | lista as pastas |
| `ver Receitas` ou `ver 1` | itens da pasta |
| `abrir 3` | ficha completa |
| `ideias Receitas` | novas ideias combinando os vídeos da pasta |
| `buscar bolo` | procura no acervo |
| `mover 3 Marketing` | troca de pasta (cria se não existir) |
| `apagar 3` | remove |
| `pergunta o que salvei sobre café?` | responde consultando o acervo e cita os itens (chamada paga) |
| `quero 3`, `fazendo 3`, `feito 3` | marca o andamento; `desmarcar 3` tira |
| `status` | lista o que está marcado |
| `perfil sou confeiteira...` | ajusta as ideias à sua realidade |
| `descrever 3 mostra como...` | você conta o que o vídeo mostra |
| `tentar 3` | analisa de novo |
| arquivo de vídeo (até 20 MB) ou print, legenda `#3` | completa um link que não abriu |

Os comandos funcionam com ou sem a barra (`/pastas` ou `pastas`).

## Página web

Mostra as pastas com capas, filtros por vídeos, produtos, ideias e andamento, busca, a ficha de cada item e as ideias. Por ela também dá para mover, apagar, pedir novas ideias e criar e copiar prompts.

O computador continua sendo o dono dos dados. O bot envia uma **cópia** para o site a cada 30 segundos e busca os pedidos feitos lá. Com o computador desligado, a página abre normalmente com a última cópia, e os pedidos ficam na fila até ele voltar. Pedir novas ideias pelo site também usa a API do Claude (tem custo).

### Ver no próprio computador antes de publicar

Rode o site de demonstração. Ele guarda tudo só na memória e mostra no Terminal a senha e as duas linhas para colocar no `.env`:

```bash
npm run site-local
```

Depois, em outro Terminal, rode `npm start` e abra http://localhost:4310.

### Publicar na internet (Vercel)

Cada pessoa publica a sua própria cópia. O plano gratuito da Vercel é para uso pessoal, não comercial.

**Jeito rápido.** Rode na pasta `acervo-bot`, num Terminal (o assistente usa o Node.js da pasta `.node`, se existir, ou o do sistema):

```bash
sh scripts/configurar-site.sh
```

Ele abre o login da Vercel, pede o banco Redis (você escolhe o plano gratuito e aceita os termos), pergunta a senha da página, cria o segredo, preenche o `.env`, publica e confere o resultado. A senha é digitada só no seu Terminal. Se o nome do projeto ou o endereço forem outros, informe `VERCEL_PROJETO`, `VERCEL_EQUIPE` e `URL_DO_SITE` antes do comando.

**Pelo painel**, se preferir fazer à mão:

1. Em **Storage**, no painel do projeto na Vercel,, adicione o **Upstash Redis** (há plano gratuito), aceite os termos e conecte ao projeto. Isso cria `KV_REST_API_URL` e `KV_REST_API_TOKEN`.
2. Gere um segredo. O comando copia o resultado sem mostrá-lo na tela:

```bash
openssl rand -hex 32 | tr -d '\n' | pbcopy
```

3. Em **Settings > Environment Variables**, no ambiente Production e marcadas como sensíveis, cadastre:
   - `SITE_SEGREDO_SINCRONIA`: cole o segredo.
   - `SITE_SENHA`: a senha para entrar na página, com 12 caracteres ou mais. Use uma que você não use em outro lugar.
4. No `.env` do bot, preencha `SITE_URL=https://seu-projeto.vercel.app` e `SITE_SEGREDO_SINCRONIA=` com o mesmo segredo. Faça isso antes de copiar outra coisa.
5. Em **Deployments**, abra o menu da publicação mais recente e escolha **Redeploy**. Sem isso, as variáveis novas não valem.
6. Reinicie o `npm start`.

Use o endereço principal acima. Os endereços longos de cada publicação pedem login na Vercel, e o bot não consegue sincronizar por eles.

Depois de mudar arquivos em `site/`, publique de novo de dentro dessa pasta, escolhendo o projeto existente:

```bash
npx vercel@latest --prod
```

### O que vai para a nuvem

Títulos, resumos, pontos, ideias, tags, anotações, links, pastas e uma miniatura de cada vídeo. O token do Telegram, a chave da API, seu perfil e os vídeos **não** são enviados. Quem souber a senha vê e altera tudo; após 10 tentativas erradas, o endereço de quem tentou fica bloqueado por 15 minutos. Trocar a senha na Vercel (e publicar de novo) encerra as sessões abertas.

Para tirar o acervo da internet, apague o projeto e o banco Redis no painel da Vercel.

O consumo de um acervo pessoal deve caber nos planos gratuitos, mas confira os limites no painel. Para consultar o banco com menos frequência, aumente `SITE_INTERVALO_SEGUNDOS`; acima de 150, a página passa a mostrar o computador como desconectado entre uma sincronização e outra.

## Produtos, ideias e prompts

**Produtos.** O bot só lê o que a loja entrega a uma visita comum; ele não tenta contornar bloqueios. Num teste feito em 03/12/2026 a partir de uma rede residencial, com poucos links:

| Loja | O que veio |
|---|---|
| Amazon | nome, destaques e foto; sem preço. Alguns links bloqueados |
| AliExpress | nome e foto; sem preço |
| Shopee e Mercado Livre | página bloqueada; sobra o nome escrito no link |

Para guardar o preço e os detalhes, mande um print da página com a legenda `#número`, ou escreva o preço junto do link. As lojas mudam as páginas com frequência. Preços são os do momento em que o item foi salvo.

**Ideias.** `ideia` seguido do texto guarda a sua anotação. O prompt gerado com `prompt número` serve para colar no Claude ou em outro assistente; o bot também faz perguntas, e a sua resposta (`prompt número ...`) melhora a versão seguinte. Os prompts ficam salvos na ficha do item, na página web e em `_prompts.md` na pasta. Cada prompt é uma chamada paga à API.

## Quando um link não abre

Instagram e Facebook (e às vezes TikTok) costumam exigir login. Nesse caso o link fica guardado na pasta **Para revisar**. As opções, da mais segura para a menos:

- enviar o arquivo do vídeo (até 20 MB, limite do Telegram para bots) com a legenda `#número`;
- usar `descrever número ...`;
- liberar o yt-dlp a usar o login do seu navegador, com `YTDLP_COOKIES_FROM_BROWSER=chrome` no `.env`. Isso dá ao programa acesso à sua sessão, e a plataforma pode restringir a conta por acesso automatizado.

Se os downloads pararem de funcionar, atualize o yt-dlp rodando `sh scripts/instalar-ytdlp.sh` de novo.

Para ver o que o bot consegue ler de um link, sem Telegram e sem custo:

```bash
npm run testar-link -- https://youtu.be/jNQXAC9IVRw
```

## Custo

Só a análise pelo Claude é paga. Estimativa (não medida) para o modelo padrão `claude-opus-5-5`: de US$ 0,05 a 0,15 por vídeo, conforme a duração da fala. Para gastar menos, use `CLAUDE_MODEL=claude-sonnet-5-5` (cerca de metade do preço) ou `claude-haiku-5-5` (bem mais barato, com análise mais simples). Se o modelo recusar um conteúdo por política de uso, a API pode tentar automaticamente um modelo substituto (não vale para o Haiku).

## Cuidados

- **O token e o arquivo `.env` são segredos.** Quem tiver o token controla o bot. Se vazar, gere outro no @BotFather com `/revoke`.
- **Privacidade no Telegram.** Conversas com bots não têm criptografia de ponta a ponta: passam pelos servidores do Telegram.
- **O que sai do computador:** imagens do vídeo, fala, descrição, link, suas anotações e seu perfil vão para a API da Anthropic.
- **Direitos e termos.** O acervo é para uso pessoal. Baixar vídeos pode contrariar os termos das plataformas, e o conteúdo continua sendo de quem o criou.

## Rodar numa caixa com Linux (opcional)

Os scripts em `scripts/caixa/` levam o bot para um computador pequeno com Linux (foi usada uma TV box com Armbian), ligado 24 horas. Crie na raiz do projeto um arquivo `.caixa`, que não vai para o repositório:

```bash
printf 'CAIXA=acervo@IP-DA-CAIXA\nENDERECOS="IP-DA-CAIXA"\n' > .caixa
```

Eles supõem uma chave SSH em `~/.ssh/id_ed25519_acervo_box` (ou informe `CHAVE=`). `preparar.sh` roda na caixa; `enviar.sh`, `migrar.sh` e `atualizar.sh` rodam no seu computador. Leia cada script antes de usar: alguns alteram o sistema da caixa.

## Para desenvolver

```bash
npm test
```

```bash
npm run typecheck
```

| Arquivo | Papel |
|---|---|
| `src/telegram.ts` | conexão, acesso e mensagens |
| `src/bot.ts` | comandos e fila de análise |
| `src/video.ts`, `src/transcribe.ts` | leitura do vídeo |
| `src/loja.ts`, `src/leitor.ts` | leitura de produtos |
| `src/ai.ts` | instruções e formato das respostas do Claude |
| `src/store.ts`, `src/export.ts` | banco e pastas |
| `src/sync.ts` | envio da cópia para o site e pedidos vindos dele |
| `site/` | página web e suas rotas |
