#!/bin/sh
# Anota temperatura, carga, memória e estado do bot, para investigar travamentos.
# Roda a cada 5 minutos pelo crontab do usuário. Grava no cartão (o /var/log é na memória).
REGISTRO=${REGISTRO:-$HOME/acervo-bot/saude.log}
MAXIMO=3000   # cerca de 10 dias

temp=$(( $(cat /sys/class/thermal/thermal_zone0/temp) / 1000 ))
carga=$(cut -d' ' -f1 /proc/loadavg)
livre=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
rede=$(cat /sys/class/net/e*/operstate 2>/dev/null | head -n 1)
printf '%s temp=%sC carga=%s memoria_livre=%sMB rede=%s bot=%s\n' \
  "$(date '+%d/%m %H:%M')" "$temp" "$carga" "$livre" "${rede:-?}" "$(systemctl is-active acervo-bot)" >>"$REGISTRO"

if [ "$(wc -l <"$REGISTRO")" -gt "$MAXIMO" ]; then
  tail -n "$MAXIMO" "$REGISTRO" >"$REGISTRO.novo" && mv "$REGISTRO.novo" "$REGISTRO"
fi
# Garante que a linha chegue ao cartão mesmo que a caixa congele logo depois.
sync "$REGISTRO"
