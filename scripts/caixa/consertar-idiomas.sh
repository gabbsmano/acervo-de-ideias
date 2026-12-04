#!/bin/sh
# Interrompe a geração de centenas de idiomas deixada pelo assistente de primeiro acesso do Armbian
# e deixa só os idiomas usados. Rode na caixa, com sudo:  sudo sh consertar-idiomas.sh
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }
passo() { printf '\n== %s\n' "$1"; }

passo "1/5 Parando o assistente de primeiro acesso e a geração de idiomas"
pkill -TERM -f armbian-firstlogin || true
sleep 3
pkill -TERM -f /usr/sbin/locale-gen || true
pkill -x localedef || true
sleep 2
pkill -KILL -f /usr/sbin/locale-gen || true
pkill -KILL -x localedef || true
# Impede que o assistente rode de novo no próximo acesso ao console.
rm -f /root/.not_logged_in_yet

passo "2/5 Idiomas que ficam: C.UTF-8, inglês e português do Brasil"
cp -n /etc/locale.gen /etc/locale.gen.antes-do-conserto
cat > /etc/locale.gen <<'IDIOMAS'
# Só os idiomas usados nesta caixa.
C.UTF-8 UTF-8
en_US.UTF-8 UTF-8
pt_BR.UTF-8 UTF-8
IDIOMAS

passo "3/5 Gerando e removendo os demais (leva alguns minutos)"
locale-gen --purge || { rm -f /usr/lib/locale/locale-archive; locale-gen; }
update-locale --reset LANG=en_US.UTF-8

passo "4/5 Encerrando as sessões de administrador abertas no console da TV e na serial"
# Elas estavam abertas desde a primeira ligação; o console volta a pedir usuário e senha.
pkill -HUP -t tty1,ttyS2 || true

passo "5/5 Conferindo"
locale -a | tr '\n' ' '; echo
echo "Temperatura do processador: $(( $(cat /sys/class/thermal/thermal_zone0/temp) / 1000 )) °C"
ps -eo pcpu,args --sort=-pcpu | sed -n 2,4p | cut -c1-90
echo
echo "Pronto."
