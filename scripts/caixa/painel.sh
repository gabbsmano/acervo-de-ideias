#!/bin/bash
# Painel de status mostrado ao entrar na caixa. Só lê informações; não altera nada.
# Segredos como tokens e chaves nunca são mostrados.

PASTA="$HOME/acervo-bot"
# Para o alinhamento das colunas contar letras acentuadas como uma só.
export LC_ALL=C.UTF-8

if [ -t 1 ] && [ "${TERM:-dumb}" != dumb ]; then
  NEGRITO=$'\e[1m'; VERDE=$'\e[32m'; AMARELO=$'\e[33m'; VERMELHO=$'\e[31m'; APAGADO=$'\e[2m'; FIM=$'\e[0m'
else
  NEGRITO=; VERDE=; AMARELO=; VERMELHO=; APAGADO=; FIM=
fi

duracao() {  # segundos -> "1 h 05 min"
  local s=$1
  if [ "$s" -ge 86400 ]; then printf '%d d %d h' $((s / 86400)) $((s % 86400 / 3600))
  elif [ "$s" -ge 3600 ]; then printf '%d h %02d min' $((s / 3600)) $((s % 3600 / 60))
  else printf '%d min' $((s / 60)); fi
}

agora=$(date +%s)

# Bot
estado=$(systemctl is-active acervo-bot 2>/dev/null)
if [ "$estado" = active ]; then
  inicio=$(date -d "$(systemctl show acervo-bot -p ActiveEnterTimestamp --value 2>/dev/null)" +%s 2>/dev/null || echo "$agora")
  bot="${VERDE}ativo${FIM} há $(duracao $((agora - inicio)))"
else
  bot="${VERMELHO}${estado:-desconhecido}${FIM}"
fi
modelo=$(sed -n 's/^CLAUDE_MODEL=//p' "$PASTA/.env" 2>/dev/null | tail -n 1 | tr -d '\r"')

# Acervo (consulta somente leitura ao banco)
acervo="indisponível"
if [ -f "$PASTA/dados/acervo.db" ]; then
  # O Python abre bem mais rápido que o Node nesta caixa.
  contagem=$(timeout 8 python3 - "$PASTA/dados/acervo.db" 2>/dev/null <<'PY'
import sqlite3, sys
c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=2)
total, prontos, em_analise = c.execute(
    "SELECT COUNT(*), COALESCE(SUM(situacao = 'pronto'), 0), COALESCE(SUM(situacao = 'processando'), 0) FROM itens"
).fetchone()
print(total, prontos, em_analise)
PY
)
  if [ -n "$contagem" ]; then
    set -- $contagem
    acervo="$1 vídeos ($2 prontos"
    [ "$3" -gt 0 ] && acervo="$acervo, ${AMARELO}$3 em análise${FIM}"
    pendentes=$(($1 - $2 - $3))
    [ "$pendentes" -gt 0 ] && acervo="$acervo, ${AMARELO}$pendentes pendentes${FIM}"
    acervo="$acervo)"
  fi
fi

# Rede
casa=; tailscale=
for ip in $(hostname -I 2>/dev/null); do
  case "$ip" in
    100.*) tailscale=$ip ;;
    *:*) ;;
    *) casa=${casa:-$ip} ;;
  esac
done

# Desligamento programado
desliga="não programado"
proximo=$(systemctl show desligar-noite.timer -p NextElapseUSecRealtime --value 2>/dev/null)
if [ -n "$proximo" ]; then
  quando=$(date -d "$proximo" +%s 2>/dev/null)
  if [ -n "$quando" ]; then
    desliga="$(date -d "@$quando" +%H:%M) (daqui a $(duracao $((quando - agora))))"
  fi
fi

# Máquina
memoria=$(free -m | awk '/^Mem:/ {printf "%d de %d MB", $3, $2}')
disco=$(df -h / | awk 'NR==2 {printf "%s de %s", $5, $2}')
temperatura=
if [ -r /sys/class/thermal/thermal_zone0/temp ]; then
  graus=$(($(cat /sys/class/thermal/thermal_zone0/temp) / 1000))
  cor=$VERDE; [ "$graus" -ge 65 ] && cor=$AMARELO; [ "$graus" -ge 75 ] && cor=$VERMELHO
  temperatura="${cor}${graus} °C${FIM}"
fi

linha() { printf '  %s%*s %s\n' "$1" $((10 - ${#1})) '' "$2"; }

printf '\n  %sAcervo de ideias%s %s· %s%s\n\n' "$NEGRITO" "$FIM" "$APAGADO" "$(date '+%d/%m %H:%M')" "$FIM"
linha "Bot" "$bot${modelo:+ ${APAGADO}($modelo)${FIM}}"
linha "Acervo" "$acervo"
linha "Rede" "${casa:-sem rede}${tailscale:+ · ${tailscale} (Tailscale)}"
pagina=$(sed -n 's/^SITE_URL=//p' "$HOME/acervo-bot/.env" 2>/dev/null | tail -n 1)
linha "Página" "${pagina:-não configurada}"
linha "Desliga" "$desliga"
linha "Máquina" "memória $memoria · disco $disco${temperatura:+ · $temperatura}"
printf '\n  %sVer o registro do bot:%s sudo journalctl -u acervo-bot -f\n\n' "$APAGADO" "$FIM"
