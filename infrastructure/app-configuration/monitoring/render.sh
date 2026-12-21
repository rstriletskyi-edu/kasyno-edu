#!/usr/bin/env bash
# Renders the monitoring config for one environment and validates it.
#
# Usage (from anywhere):
#   APP_ENV=dev APP_DOMAIN=dev.edu-kasyno.online infrastructure/app-configuration/monitoring/render.sh [OUT_DIR]
#
# OUT_DIR defaults to infrastructure/app-configuration/monitoring-config (gitignored), the folder
# docker-compose.monitoring.yml mounts. CD renders on the GitHub runner and copies the result to
# /opt/kasyno/monitoring-config on the server.
#
# Environment:
#   APP_ENV, APP_DOMAIN       required, e.g. dev / dev.edu-kasyno.online
#   HOST_METRICS              true (default): scrape node-exporter and cAdvisor (Linux hosts only)
#   ALERT_EMAIL_TO, SMTP_FROM, SMTP_SMARTHOST, SMTP_USER
#                             all set: alerts are emailed; any missing: no emails (alerts still fire)
#   VALIDATE                  true (default): check the result with promtool, amtool and blackbox (Docker)
set -euo pipefail

: "${APP_ENV:?APP_ENV is required (dev or prod)}"
: "${APP_DOMAIN:?APP_DOMAIN is required, e.g. dev.edu-kasyno.online}"
HOST_METRICS="${HOST_METRICS:-true}"
VALIDATE="${VALIDATE:-true}"

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE_PATH="$SRC/../docker-compose.monitoring.yml"
OUT="${1:-$SRC/../monitoring-config}"

export APP_ENV APP_DOMAIN ALERT_EMAIL_TO="${ALERT_EMAIL_TO:-}" SMTP_FROM="${SMTP_FROM:-}" \
  SMTP_SMARTHOST="${SMTP_SMARTHOST:-}" SMTP_USER="${SMTP_USER:-}"
# Only these variables are replaced; anything else with a $ (e.g. alert templates) stays as is.
VARS='${APP_ENV} ${APP_DOMAIN} ${ALERT_EMAIL_TO} ${SMTP_FROM} ${SMTP_SMARTHOST} ${SMTP_USER}'

rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$SRC/prometheus" "$SRC/blackbox" "$SRC/grafana" "$OUT/"
mkdir -p "$OUT/alertmanager"

for template in "$OUT/prometheus/prometheus.yml.tmpl" "$OUT/blackbox/blackbox.yml.tmpl"; do
  envsubst "$VARS" < "$template" > "${template%.tmpl}"
  rm "$template"
done

if [[ -n "$ALERT_EMAIL_TO" && -n "$SMTP_FROM" && -n "$SMTP_SMARTHOST" && -n "$SMTP_USER" ]]; then
  envsubst "$VARS" < "$SRC/alertmanager/alertmanager.email.yml.tmpl" > "$OUT/alertmanager/alertmanager.yml"
  echo "Alertmanager: email to $ALERT_EMAIL_TO"
else
  cp "$SRC/alertmanager/alertmanager.no-email.yml" "$OUT/alertmanager/alertmanager.yml"
  echo "Alertmanager: no SMTP settings, alerts are not emailed"
fi

if [[ "$HOST_METRICS" != "true" ]]; then
  sed -i.bak '/# BEGIN linux-host/,/# END linux-host/d' "$OUT/prometheus/prometheus.yml"
  rm "$OUT/prometheus/prometheus.yml.bak"
  echo "Host metrics: off (no node-exporter / cAdvisor)"
fi

if grep -rn '\${' "$OUT/prometheus/prometheus.yml" "$OUT/blackbox/blackbox.yml" "$OUT/alertmanager/alertmanager.yml"; then
  echo "Unrendered \${...} left in the config above" >&2
  exit 1
fi

if [[ "$VALIDATE" == "true" ]]; then
  image() { grep -m1 "image: $1" "$COMPOSE_FILE_PATH" | awk '{print $2}'; }

  docker run --rm --entrypoint promtool -v "$OUT/prometheus:/etc/prometheus:ro" \
    "$(image prom/prometheus)" check config /etc/prometheus/prometheus.yml
  docker run --rm --entrypoint amtool -v "$OUT/alertmanager:/etc/alertmanager:ro" \
    "$(image prom/alertmanager)" check-config /etc/alertmanager/alertmanager.yml
  docker run --rm -v "$OUT/blackbox:/etc/blackbox_exporter:ro" \
    "$(image prom/blackbox-exporter)" --config.file=/etc/blackbox_exporter/blackbox.yml --config.check
  for dashboard in "$OUT"/grafana/dashboards/*.json; do
    python3 -m json.tool "$dashboard" > /dev/null
  done
  echo "Monitoring config for $APP_ENV is valid: $OUT"
fi
