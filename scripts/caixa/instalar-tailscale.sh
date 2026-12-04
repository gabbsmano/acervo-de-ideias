#!/bin/sh
# Instala o Tailscale na caixa (Debian trixie, ARM de 32 bits) e a liga à sua conta.
# Rode na caixa, com sudo:  sudo sh instalar-tailscale.sh
# Para remover depois:     sudo apt-get remove --purge tailscale && sudo rm /etc/apt/sources.list.d/tailscale.list
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }

PIN=/etc/apt/preferences.d/zz-instalacao-sem-beta-armbian
trap 'rm -f "$PIN"' EXIT
passo() { printf '\n== %s\n' "$1"; }

passo "1/4 Repositório oficial do Tailscale"
curl -fsSL --retry 5 https://pkgs.tailscale.com/stable/debian/trixie.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL --retry 5 https://pkgs.tailscale.com/stable/debian/trixie.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list

passo "2/4 Instalando o pacote"
apt-get update || true
instalar() {
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o Acquire::Retries=3 tailscale
}
if ! instalar; then
  # O servidor beta do Armbian às vezes falha; só nesta instalação, usa-se apenas o Debian e o Tailscale.
  echo "Falhou; tentando só com Debian e Tailscale."
  printf 'Package: *\nPin: origin "beta.armbian.com"\nPin-Priority: -1\n' > "$PIN"
  apt-get install -y -f --no-install-recommends -o Acquire::Retries=3 || true
  dpkg --configure -a
  instalar
fi

passo "3/4 Limitando o uso de memória"
mkdir -p /etc/systemd/system/tailscaled.service.d
cat > /etc/systemd/system/tailscaled.service.d/memoria.conf <<'CONF'
[Service]
Environment=GOMEMLIMIT=80MiB
CONF
systemctl daemon-reload
systemctl enable --now tailscaled
systemctl restart tailscaled
sleep 3

passo "4/4 Ligando à sua conta"
echo "Vai aparecer um endereço https://login.tailscale.com/... Abra no navegador e autorize."
echo "O comando espera até 10 minutos pela sua aprovação."
# Sem alterar o DNS nem as rotas da caixa, e sem o SSH próprio do Tailscale.
timeout 600 tailscale up --hostname=caixa-acervo --accept-dns=false --accept-routes=false --ssh=false

echo
tailscale status | head -5
echo "Endereço privado da caixa: $(tailscale ip -4)"
