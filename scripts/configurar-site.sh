#!/bin/sh
# Configura o site publicado: banco Redis, segredo de sincronia e senha.
# Rode no seu Terminal: a senha é digitada só ali e nunca aparece na tela.
set -eu
cd "$(dirname "$0")/.."
. scripts/ambiente.sh

# Para mudar: VERCEL_PROJETO (nome do projeto), VERCEL_EQUIPE (equipe) e URL_DO_SITE (endereço principal).
PROJETO=${VERCEL_PROJETO:-acervo-de-ideias}
EQUIPE=${VERCEL_EQUIPE:-}
URL=${URL_DO_SITE:-https://$PROJETO.vercel.app}
PAINEL="https://vercel.com/dashboard"

parar() {
  echo "" >&2
  echo "$1" >&2
  exit 1
}
passo() {
  echo ""
  echo "== $1"
}
vc() {
  npx --yes vercel@latest "$@"
}

command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' ||
  parar "Instale o Node.js 22 ou mais novo (https://nodejs.org), abra um Terminal novo e rode de novo."

[ -f .env ] || cp .env.example .env
chmod 600 .env

passo "1/5 Entrar na Vercel"
vc whoami >/dev/null 2>&1 || vc login
(cd site && vc link --yes --project "$PROJETO" ${EQUIPE:+--scope "$EQUIPE"}) ||
  parar "Não consegui ligar a pasta ao projeto $PROJETO. Confira se entrou na conta certa."

passo "2/5 Banco Redis"
tem_redis() {
  (cd site && vc env list --environment production 2>&1) | grep -Eq 'KV_REST_API_URL|UPSTASH_REDIS_REST_URL'
}
if tem_redis; then
  echo "Já existe um banco ligado ao projeto."
else
  echo "Vou pedir à Vercel um Upstash Redis. Escolha o plano gratuito."
  echo "Leia os termos antes de aceitar."
  (cd site && vc integration add upstash/upstash-kv) || true
  tem_redis || parar "O banco ainda não está ligado. Adicione-o em $PAINEL (projeto $PROJETO, aba Storage), ligue ao projeto e rode este comando de novo."
fi

passo "3/5 Segredo de sincronia e senha"
# Reaproveita o segredo que já estiver no .env; senão cria um.
segredo=$(sed -n 's/^SITE_SEGREDO_SINCRONIA=//p' .env | tail -n 1 | tr -d '\r"'\''')
[ "${#segredo}" -ge 32 ] || segredo=$(openssl rand -hex 32)

restaurar_terminal() {
  stty echo 2>/dev/null || true
}
trap restaurar_terminal EXIT
trap 'exit 130' INT TERM
perguntar() {
  printf '%s' "$1"
  stty -echo 2>/dev/null || true
  IFS= read -r resposta || parar "Entrada encerrada; nada foi publicado."
  restaurar_terminal
  echo ""
}
while :; do
  perguntar "Crie a senha da página (12 caracteres ou mais, não aparece ao digitar): "
  senha=$resposta
  if [ "${#senha}" -lt 12 ]; then
    echo "Muito curta."
    continue
  fi
  perguntar "Digite de novo: "
  [ "$resposta" = "$senha" ] && break
  echo "As duas não são iguais."
done

# Os valores vão pela entrada padrão, para não ficarem visíveis na lista de processos.
printf '%s' "$segredo" | (cd site && vc env add SITE_SEGREDO_SINCRONIA --environment production --sensitive --force --yes) ||
  parar "Não consegui cadastrar o segredo na Vercel."
printf '%s' "$senha" | (cd site && vc env add SITE_SENHA --environment production --sensitive --force --yes) ||
  parar "Não consegui cadastrar a senha na Vercel."
unset senha resposta

passo "4/5 Preencher o .env do bot"
novo=$(mktemp .env.XXXXXX)
grep -Ev '^(SITE_URL|SITE_SEGREDO_SINCRONIA)=' .env >"$novo" || true
printf '\nSITE_URL=%s\nSITE_SEGREDO_SINCRONIA=%s\n' "$URL" "$segredo" >>"$novo"
mv "$novo" .env
chmod 600 .env
echo "Pronto."

passo "5/5 Publicar e conferir"
(cd site && vc --prod --yes) || parar "A publicação falhou. Veja a mensagem acima."

pagina=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$URL/api/dados" || true)
sincronia=$(printf 'authorization: Bearer %s\n' "$segredo" |
  curl -s -o /dev/null -w '%{http_code}' --max-time 30 -H @- \
    -H 'content-type: application/json' -d '{}' "$URL/api/sincronizar" || true)

# Sem login, a página deve pedir senha (401); com o segredo, a sincronia deve gravar no banco (200).
if [ "$pagina" = 401 ] && [ "$sincronia" = 200 ]; then
  echo ""
  echo "Tudo certo. Abra $URL e entre com a sua senha."
  echo "Depois inicie o bot com: sh scripts/iniciar.sh"
else
  parar "Algo ainda não está certo (página: $pagina, sincronia: $sincronia). Veja os registros em $PAINEL (projeto $PROJETO, aba Logs)."
fi
