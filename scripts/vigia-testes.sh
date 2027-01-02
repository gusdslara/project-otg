#!/usr/bin/env bash
# Roda a suíte do servidor e encerra o arquivo de teste que passar do prazo: o Node segura a saída dele até o fim, e sem isto
# um arquivo travado leva o trabalho inteiro ao limite do GitHub sem dizer qual foi. Encerrado, ele falha com nome, e os outros seguem.
#   bash scripts/vigia-testes.sh <segundos por arquivo> <comando...>
set -uo pipefail
[ "$#" -ge 2 ] || { echo 'Uso: bash scripts/vigia-testes.sh <segundos> <comando...>' >&2; exit 2; }
limit=$1; shift
step=$(( limit < 60 ? 1 : 15 ))
# Só os arquivos abertos pelo "node --test" deste comando: o próprio comando leva o asterisco, e não um arquivo.
watch() {
  while sleep "$step"; do
    ps -eo pid=,ppid=,etimes=,args= | awk -v root="$1" -v limit="$limit" '
      { parent[$1] = $2; age[$1] = $3; line[$1] = $0 }
      END { for (pid in line) if (age[pid] > limit && line[pid] ~ /\.test\.[a-z]+$/ && line[pid] !~ /\*/) { up = pid; while (up > 1 && up != root) up = parent[up]; if (up == root) { n = split(line[pid], word, " "); print pid, word[n] } } }' |
      while read -r pid file; do echo "Passou de $limit s e foi encerrado: $file" >&2; kill -TERM "$pid"; done
  done
}
"$@" & command=$!
watch "$command" & watcher=$!
wait "$command"; code=$?
kill "$watcher" 2>/dev/null
exit "$code"
