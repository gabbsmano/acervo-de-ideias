#!/bin/sh
# Envia o código novo do bot para a caixa e reinicia o serviço. Rode no Mac.
# Não mexe no .env nem nos dados. Se o package.json mudou, rode enviar.sh.
set -eu
cd "$(dirname "$0")/../.."
# O endereço da caixa fica no arquivo .caixa (fora do repositório). Exemplo: CAIXA=acervo@IP-DA-CAIXA
if [ -f .caixa ]; then . ./.caixa; fi
CAIXA=${CAIXA:?Defina CAIXA=usuario@ip ou crie o arquivo .caixa}
CHAVE=${CHAVE:-$HOME/.ssh/id_ed25519_acervo_box}
caixa() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$CAIXA" "$@"; }

echo "== Enviando o código"
COPYFILE_DISABLE=1 tar -cf - src scripts package.json package-lock.json 2>/dev/null | caixa 'cd ~/acervo-bot && tar -xf - 2>/dev/null'
echo "== Reiniciando o bot"
caixa 'sudo systemctl restart acervo-bot'
sleep 25
caixa 'echo "ativo: $(systemctl is-active acervo-bot)"; sudo journalctl -u acervo-bot -n 8 --no-pager | cut -c1-160'
