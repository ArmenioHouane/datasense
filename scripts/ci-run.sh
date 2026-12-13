#!/usr/bin/env bash
# Corre um comando e, se falhar, publica as linhas de erro como anotação do GitHub Actions.
# Assim o motivo da falha lê-se no resumo do run e na API (check-runs/<id>/annotations), sem abrir logs.
# Uso: bash scripts/ci-run.sh "Nome do passo" comando [args...]
set -o pipefail
title="$1"; shift
log="$(mktemp)"
"$@" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
if [ "$code" -ne 0 ]; then
  body="$(grep -E 'error TS|error|Error|✖|FAIL|not ok|✕|●' "$log" | head -60 || true)"
  [ -z "$body" ] && body="$(tail -40 "$log")"
  body="${body//'%'/%25}"; body="${body//$'\r'/%0D}"; body="${body//$'\n'/%0A}"
  echo "::error title=${title} falhou::${body:0:60000}"
fi
exit "$code"
