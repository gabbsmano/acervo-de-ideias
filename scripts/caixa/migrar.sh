#!/bin/sh
# Leva o .env e os dados do Mac para a caixa e liga o bot lá. Rode no Mac.
# O bot do Mac precisa estar PARADO: o Telegram só aceita uma instância por vez.
set -eu
cd "$(dirname "$0")/../.."
# O endereço da caixa fica no arquivo .caixa (fora do repositório). Exemplo: CAIXA=acervo@IP-DA-CAIXA
if [ -f .caixa ]; then . ./.caixa; fi
CAIXA=${CAIXA:?Defina CAIXA=usuario@ip ou crie o arquivo .caixa}
CHAVE=${CHAVE:-$HOME/.ssh/id_ed25519_acervo_box}
caixa() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$CAIXA" "$@"; }

if pgrep -f 'node .*src/index.ts' >/dev/null 2>&1; then
  echo "O bot ainda está rodando neste Mac. Pare-o antes (Ctrl+C na aba dele)." >&2
  exit 1
fi
[ -f .env ] || { echo "Não achei o arquivo .env." >&2; exit 1; }
[ -f dados/acervo.db ] || { echo "Não achei dados/acervo.db." >&2; exit 1; }

echo "== Copiando os dados (banco, fichas e modelos)"
# Os modelos de transcrição não servem na caixa.
COPYFILE_DISABLE=1 tar -cf - --exclude='dados/modelos' dados | caixa 'cd ~/acervo-bot && tar -xf -'

echo "== Enviando o .env, com os ajustes para a caixa"
{
  grep -Ev '^(TRANSCREVER|FFMPEG_PATH|YTDLP_PATH|MAX_MEGABYTES_VIDEO|PASTA_DADOS)=' .env
  printf '\nTRANSCREVER=nao\nFFMPEG_PATH=/usr/bin/ffmpeg\nMAX_MEGABYTES_VIDEO=100\n'
} | caixa 'umask 077; cat > ~/acervo-bot/.env'

echo "== Ligando o bot na caixa"
caixa 'sudo systemctl restart acervo-bot'
sleep 20
caixa 'sudo systemctl status acervo-bot | head -12; sudo journalctl -u acervo-bot -n 15 --no-pager' || true
