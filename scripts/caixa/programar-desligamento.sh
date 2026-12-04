#!/bin/sh
# Programa o desligamento diário e limpo da caixa. Rode na caixa, com sudo:
#   sudo sh programar-desligamento.sh 23:25
# Para cancelar:  sudo systemctl disable --now desligar-noite.timer
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }

HORA=${1:-23:25}
case "$HORA" in
  [01][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
  *) echo "Use o formato HH:MM, por exemplo 23:25." >&2; exit 1 ;;
esac

cat > /etc/systemd/system/desligar-noite.service <<'UNIDADE'
[Unit]
Description=Desligamento limpo da caixa antes de a tomada cortar a energia

[Service]
Type=oneshot
# Sem o relógio acertado pela internet, a hora não é confiável: nesse caso não desliga.
ExecStart=/bin/sh -c 'if [ "$(timedatectl show -p NTPSynchronized --value)" = yes ]; then exec /usr/bin/systemctl poweroff; else echo "Relógio ainda não sincronizado; não vou desligar."; fi'
UNIDADE

cat > /etc/systemd/system/desligar-noite.timer <<UNIDADE
[Unit]
Description=Desliga a caixa todos os dias às $HORA

[Timer]
OnCalendar=*-*-* $HORA:00
# Não recupera horários perdidos: se a caixa ligar depois da hora, espera o dia seguinte.
Persistent=false
AccuracySec=1s

[Install]
WantedBy=timers.target
UNIDADE

systemd-analyze verify /etc/systemd/system/desligar-noite.service /etc/systemd/system/desligar-noite.timer
systemctl daemon-reload
systemctl enable --now desligar-noite.timer
echo
systemctl list-timers desligar-noite.timer --no-pager
echo
echo "Pronto: a caixa desliga todos os dias às $HORA (fuso: $(timedatectl show -p Timezone --value))."
