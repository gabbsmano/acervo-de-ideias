#!/bin/sh
# Envia o código do bot para a caixa e instala as dependências. Rode no Mac.
# Não envia o .env nem a pasta dados: isso é feito por migrar.sh, com o bot do Mac parado.
set -eu
cd "$(dirname "$0")/../.."
# O endereço da caixa fica no arquivo .caixa (fora do repositório). Exemplo: CAIXA=acervo@IP-DA-CAIXA
if [ -f .caixa ]; then . ./.caixa; fi
CAIXA=${CAIXA:?Defina CAIXA=usuario@ip ou crie o arquivo .caixa}
CHAVE=${CHAVE:-$HOME/.ssh/id_ed25519_acervo_box}
caixa() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$CAIXA" "$@"; }

echo "== Enviando o código"
COPYFILE_DISABLE=1 tar -cf - package.json package-lock.json src scripts | caixa 'cd ~/acervo-bot && tar -xf -'

echo "== Instalando o leitor de vídeos (yt-dlp)"
caixa 'cd ~/acervo-bot && sh scripts/instalar-ytdlp.sh'

echo "== Instalando as dependências (sem a transcrição, que não existe para ARM de 32 bits)"
caixa 'cd ~/acervo-bot && npm ci --omit=dev --omit=optional --no-audit --no-fund'

echo "== Conferindo"
caixa 'cd ~/acervo-bot && ./bin/yt-dlp --version && node --version && ffmpeg -version | head -1'
