#!/bin/sh
# Prepara a TV box (Debian, ARM de 32 bits) para rodar o bot. Rode na caixa, com sudo:
#   sudo sh preparar.sh
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }

USUARIO=${SUDO_USER:-acervo}
PASTA=/home/$USUARIO/acervo-bot
NODE_VERSAO=v22.23.5
NODE_ARQUIVO=node-$NODE_VERSAO-linux-armv7l.tar.xz

passo() { printf '\n== %s\n' "$1"; }

PIN=/etc/apt/preferences.d/zz-instalacao-sem-beta-armbian
limpar() {
  rm -f "$PIN"
  [ -z "${tmp:-}" ] || rm -rf "$tmp"
}
trap limpar EXIT

[ "$(uname -m)" = armv7l ] || { echo "Este script é para ARM de 32 bits (armv7l); esta máquina é $(uname -m)." >&2; exit 1; }

passo "1/6 Pacotes do sistema"
apt-get update || true
instalar() {
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends --fix-missing \
    -o Acquire::Retries=3 ffmpeg ca-certificates curl xz-utils python3
}
if ! instalar; then
  # O servidor beta do Armbian às vezes responde com erro. Só nesta instalação, usa-se apenas o Debian.
  echo "O servidor beta do Armbian falhou; usando só os pacotes do Debian nesta instalação."
  printf 'Package: *\nPin: origin "beta.armbian.com"\nPin-Priority: -1\n' > "$PIN"
  # A tentativa anterior pode ter deixado pacotes pela metade: conserta antes de instalar de novo.
  apt-get install -y -f --no-install-recommends -o Acquire::Retries=3 || true
  dpkg --configure -a
  instalar
fi
rm -f "$PIN"

passo "2/6 Fuso horário"
timedatectl set-timezone America/Sao_Paulo || echo "Não consegui ajustar o fuso; siga adiante."

passo "3/6 Node.js $NODE_VERSAO"
if [ -x /opt/node/bin/node ] && [ "$(/opt/node/bin/node --version)" = "$NODE_VERSAO" ]; then
  echo "Já instalado."
else
  tmp=$(mktemp -d)
  curl -fsSL --retry 5 -o "$tmp/$NODE_ARQUIVO" "https://nodejs.org/dist/$NODE_VERSAO/$NODE_ARQUIVO"
  curl -fsSL --retry 5 -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSAO/SHASUMS256.txt"
  (cd "$tmp" && grep " $NODE_ARQUIVO\$" SHASUMS256.txt | sha256sum -c -) ||
    { echo "A verificação do Node.js falhou; nada foi instalado." >&2; exit 1; }
  mkdir -p /opt
  tar -xJf "$tmp/$NODE_ARQUIVO" -C /opt
  ln -sfn "/opt/node-$NODE_VERSAO-linux-armv7l" /opt/node
  for programa in node npm npx; do ln -sf "/opt/node/bin/$programa" "/usr/local/bin/$programa"; done
fi
node --version

passo "4/6 Pastas do bot"
install -d -o "$USUARIO" -g "$USUARIO" "$PASTA" "$PASTA/tmp"

passo "5/6 Serviço que liga o bot sozinho"
cat > /etc/systemd/system/acervo-bot.service <<UNIDADE
[Unit]
Description=Bot do acervo de ideias
After=network-online.target
Wants=network-online.target

[Service]
User=$USUARIO
WorkingDirectory=$PASTA
# Os vídeos baixados vão para o disco, e não para a memória.
Environment=TMPDIR=$PASTA/tmp
Environment=NODE_OPTIONS=--max-old-space-size=320
ExecStart=/usr/local/bin/node --disable-warning=ExperimentalWarning --env-file=$PASTA/.env src/index.ts
Restart=always
RestartSec=15
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIDADE
systemctl daemon-reload
systemctl enable acervo-bot

passo "6/6 Permissão para gerenciar só o serviço do bot"
# Sem isto, ligar, desligar e ler o registro do bot exigiria a senha a cada vez.
regra=$(mktemp)
cat > "$regra" <<REGRA
$USUARIO ALL=(root) NOPASSWD: /usr/bin/systemctl start acervo-bot, /usr/bin/systemctl stop acervo-bot, /usr/bin/systemctl restart acervo-bot, /usr/bin/systemctl status acervo-bot, /usr/bin/journalctl -u acervo-bot *
REGRA
visudo -cf "$regra" >/dev/null && install -m 440 "$regra" /etc/sudoers.d/acervo-bot
rm -f "$regra"

echo
echo "Pronto. Falta enviar o bot e os dados do Mac."
