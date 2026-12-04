#!/bin/sh
# Baixa o yt-dlp oficial (github.com/yt-dlp/yt-dlp) para bin/ e confere o SHA-256.
# Rode de novo quando os downloads pararem de funcionar: isso atualiza o programa.
set -eu
cd "$(dirname "$0")/.."
case "$(uname -s)-$(uname -m)" in
  Darwin-*) arquivo=yt-dlp_macos ;;
  Linux-x86_64) arquivo=yt-dlp_linux ;;
  Linux-aarch64) arquivo=yt-dlp_linux_aarch64 ;;
  # Sem programa pronto para ARM de 32 bits: usa a versão em Python (precisa do python3).
  Linux-armv7l | Linux-armv8l) arquivo=yt-dlp ;;
  *) echo "Sistema não previsto. Instale o yt-dlp e defina YTDLP_PATH no .env." >&2; exit 1 ;;
esac
base=https://github.com/yt-dlp/yt-dlp/releases/latest/download
mkdir -p bin
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fL --progress-bar "$base/$arquivo" -o "$tmp/$arquivo"
curl -fsSL "$base/SHA2-256SUMS" -o "$tmp/SHA2-256SUMS"
esperado=$(awk -v f="$arquivo" '$2 == f { print $1 }' "$tmp/SHA2-256SUMS")
if command -v shasum >/dev/null 2>&1; then
  obtido=$(shasum -a 256 "$tmp/$arquivo" | awk '{ print $1 }')
else
  obtido=$(sha256sum "$tmp/$arquivo" | awk '{ print $1 }')
fi
if [ -z "$esperado" ] || [ "$esperado" != "$obtido" ]; then
  echo "A verificação do arquivo falhou; nada foi instalado." >&2
  exit 1
fi
mv "$tmp/$arquivo" bin/yt-dlp
chmod +x bin/yt-dlp
echo "Instalado: yt-dlp $(bin/yt-dlp --version)"
