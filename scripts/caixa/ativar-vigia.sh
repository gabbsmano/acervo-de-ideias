#!/bin/sh
# Liga o vigia de hardware (watchdog): se o sistema congelar, a caixa reinicia sozinha.
# Rode na caixa, com sudo:  sudo sh ativar-vigia.sh
# Para desligar:  sudo rm /etc/systemd/system.conf.d/vigia.conf && sudo systemctl daemon-reexec
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }
[ -e /dev/watchdog0 ] || { echo "Esta máquina não tem vigia de hardware." >&2; exit 1; }

mkdir -p /etc/systemd/system.conf.d
cat > /etc/systemd/system.conf.d/vigia.conf <<'CONF'
[Manager]
# O sistema precisa dar sinal de vida ao hardware; se parar, a caixa é reiniciada.
RuntimeWatchdogSec=30
# Se um reinício travar no meio, o hardware força depois deste prazo.
RebootWatchdogSec=2min
CONF
systemctl daemon-reexec
sleep 3

echo "Configurado no sistema: $(systemctl show -p RuntimeWatchdogUSec --value)"
echo "Vigia de hardware: $(cat /sys/class/watchdog/watchdog0/state 2>/dev/null || echo '?'), prazo de $(cat /sys/class/watchdog/watchdog0/timeout 2>/dev/null || echo '?') s"
echo "Bot: $(systemctl is-active acervo-bot)"
echo "Pronto."
