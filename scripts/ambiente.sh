# Usa o Node.js guardado na pasta .node do projeto, se houver. Rodar a partir da raiz do projeto.
for pasta_do_node in "$PWD"/.node/*/bin; do
  if [ -x "$pasta_do_node/node" ]; then
    PATH="$pasta_do_node:$PATH"
    export PATH
  fi
done
