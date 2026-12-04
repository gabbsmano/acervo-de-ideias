#!/bin/sh
# Cópia de segurança do acervo: traz da caixa o banco e as fichas para este Mac.
# Uso:  sh ~/acervo-copias/copiar-dados.sh
# Funciona em casa ou, com o Tailscale ligado, de fora. O bot não precisa parar.
# Não copia o .env (token e chaves).
#
# Para restaurar numa caixa (substitui o acervo dela):
#   tar -xzf acervo-DATA.tar.gz                              (gera a pasta "dados")
#   ssh -i ~/.ssh/id_ed25519_acervo_box acervo@IP-DA-CAIXA 'sudo systemctl stop acervo-bot'
#   scp -i ~/.ssh/id_ed25519_acervo_box -r dados acervo@IP-DA-CAIXA:acervo-bot/
#   ssh -i ~/.ssh/id_ed25519_acervo_box acervo@IP-DA-CAIXA 'sudo systemctl start acervo-bot'
set -eu
umask 077
DESTINO=${DESTINO:-$HOME/acervo-copias}
CHAVE=${CHAVE:-$HOME/.ssh/id_ed25519_acervo_box}
# Os endereços ficam num arquivo .caixa, ao lado deste script ou na raiz do projeto (fora do repositório).
# Exemplo: ENDERECOS="IP-NA-REDE-DE-CASA IP-DO-TAILSCALE"
aqui=$(cd "$(dirname "$0")" && pwd)
for arquivo in "$aqui/.caixa" "$aqui/../../.caixa"; do
  if [ -f "$arquivo" ]; then . "$arquivo"; break; fi
done
ENDERECOS=${ENDERECOS:?Defina ENDERECOS ou crie o arquivo .caixa}

caixa() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10 "acervo@$ENDERECO" "$@"; }

ENDERECO=
for e in $ENDERECOS; do
  ENDERECO=$e
  if caixa true 2>/dev/null; then break; fi
  ENDERECO=
done
[ -n "$ENDERECO" ] || {
  echo "Não alcancei a caixa. Confira se ela está ligada e, fora de casa, se o Tailscale está ativo." >&2
  exit 1
}

mkdir -p "$DESTINO"
chmod 700 "$DESTINO"
nome="acervo-$(date +%Y-%m-%d_%H%M%S).tar.gz"
parcial="$DESTINO/.$nome.parcial"
conferencia=$(mktemp -d)
trap 'rm -f "$parcial"; rm -rf "$conferencia"' EXIT

echo "Copiando da caixa ($ENDERECO)..."
caixa 'set -eu
cd ~/acervo-bot
mkdir -p tmp
t=$(mktemp -d tmp/copia.XXXXXX)
trap "rm -rf \"$t\"" EXIT
mkdir -p "$t/dados"
# Cópia consistente do banco, mesmo com o bot gravando.
python3 -c "
import sqlite3, sys
origem = sqlite3.connect(\"file:dados/acervo.db?mode=ro\", uri=True, timeout=30)
destino = sqlite3.connect(sys.argv[1])
origem.backup(destino)
destino.close()
" "$t/dados/acervo.db"
[ ! -d dados/acervo ] || cp -R dados/acervo "$t/dados/"
tar -czf - -C "$t" dados' > "$parcial"

echo "Conferindo..."
tar -xzf "$parcial" -C "$conferencia"
python3 -I - "$conferencia/dados/acervo.db" <<'PY'
import sqlite3, sys
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
estado = db.execute("PRAGMA integrity_check").fetchone()[0]
if estado != "ok":
    sys.exit(f"O banco copiado está com problema: {estado}")
videos = db.execute("SELECT COUNT(*) FROM itens").fetchone()[0]
capas = db.execute("SELECT COUNT(*) FROM capas").fetchone()[0]
print(f"Banco íntegro: {videos} vídeos e {capas} miniaturas.")
PY
fichas=$(find "$conferencia/dados" -name '*.md' | wc -l | tr -d ' ')

mv "$parcial" "$DESTINO/$nome"
echo "Fichas: $fichas arquivos."
echo "Salvo em: $DESTINO/$nome ($(du -h "$DESTINO/$nome" | cut -f1 | tr -d ' '))"
echo "Cópias guardadas: $(ls "$DESTINO"/acervo-*.tar.gz | wc -l | tr -d ' '). Nenhuma antiga é apagada automaticamente."
