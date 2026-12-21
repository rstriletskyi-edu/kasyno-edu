# Monitoring and alerting

Metrics, alerts and a status dashboard for each environment. Every server runs its own stack
next to the app; the configuration lives in git and CD deploys it, so nothing is set up by hand.

| Part | What it does |
| --- | --- |
| Backend `/metrics` | Requests, errors and latency per route, plus memory and CPU of the backend process |
| Prometheus | Reads all metrics every 15 s, keeps them 15 days (at most 2 GB), evaluates the alert rules |
| blackbox-exporter | Opens the site like a visitor: through Cloudflare, and directly on nginx (TLS certificate) |
| node-exporter, cAdvisor | CPU, memory and disk of the VM and of each container (Linux servers only) |
| Alertmanager | Sends alert emails (prod: all alerts, dev: only critical ones) |
| Grafana | The **Kasyno Edu: Status** dashboard |
| UptimeRobot (external) | Checks `/api/health` from outside: still alerts when the whole server is down |

## Files

```
infrastructure/app-configuration/
├── docker-compose.monitoring.yml     the monitoring containers
└── monitoring/
    ├── render.sh                     fills in per-environment values and validates everything
    ├── prometheus/prometheus.yml.tmpl   what is scraped
    ├── prometheus/alerts.yml         alert rules
    ├── blackbox/blackbox.yml.tmpl    how the site is checked
    ├── alertmanager/                 email (with SMTP settings) or no-email variant
    └── grafana/                      data sources and the dashboard JSON
```

Environment differences are only the values `render.sh` fills in: `APP_ENV`, `APP_DOMAIN`, the
email settings and `HOST_METRICS` (`false` on a Windows host, which has no node-exporter/cAdvisor).

## GitHub settings (per environment: Settings > Environments > dev / prod)

| Name | Kind | Required | Example |
| --- | --- | --- | --- |
| `GRAFANA_ADMIN_PASSWORD` | secret | yes (deploy fails without it) | a long random password |
| `GRAFANA_ADMIN_USER` | variable | no (default `admin`) | `admin` |
| `SMTP_PASSWORD` | secret | for email | Gmail app password |
| `SMTP_USER` | variable | for email | `kasyno.alerts@gmail.com` |
| `SMTP_FROM` | variable | for email | `kasyno.alerts@gmail.com` |
| `SMTP_SMARTHOST` | variable | for email | `smtp.gmail.com:587` |
| `ALERT_EMAIL_TO` | variable | for email | `team@example.com` (comma-separated for several) |

Without the four email variables, alerts still fire and show in Grafana, but nobody is emailed.
Gmail: use a dedicated account with 2-step verification and create an app password
(Google Account > Security > App passwords). Credentials must not contain a single quote (`'`).

**The Grafana password is set only on Grafana's first start.** Changing the secret later does not
change it. To change it on the server:

```bash
cd /opt/kasyno
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml exec grafana \
  grafana cli admin reset-admin-password 'NEW_PASSWORD'
```

then update the secret too, so a rebuilt server gets the same one.

## Opening Grafana, Prometheus and Alertmanager

They listen on `127.0.0.1` of the server only. Open an SSH tunnel from your computer:

```bash
ssh -L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090 -L 9093:127.0.0.1:9093 ubuntu@<server>
```

- Grafana: <http://localhost:3000> (dashboard **Kasyno Edu: Status** opens first)
- Prometheus: <http://localhost:9090> (Status > Targets: everything should be `UP`, except as noted below)
- Alertmanager: <http://localhost:9093>

## Alerts

| Alert | Fires when | Severity |
| --- | --- | --- |
| SiteDown | the site through Cloudflare fails for 3 min | critical |
| OriginDown | nginx on the server fails for 3 min | critical |
| BackendDown | Prometheus cannot read `backend:8000/metrics` for 2 min | critical |
| CertExpiringSoon / CertExpiringCritical | the certbot certificate has < 21 / < 7 days left | warning / critical |
| HighErrorRate | > 5% of requests return 5xx for 5 min (with real traffic) | critical |
| HighLatency | p95 > 2 s for 10 min (LLM grading excluded) | warning |
| DiskAlmostFull / DiskFull | disk > 85% / > 95% | warning / critical |
| MemoryHigh | RAM > 90% for 10 min | warning |
| MonitoringTargetDown | an exporter or Alertmanager is down for 5 min | warning |

Alertmanager emails every alert on prod and only `critical` ones on dev, and repeats a still-firing
alert every 4 hours. To silence an alert during planned work: Alertmanager > New silence.

## On the server: always use both compose files

CD runs every command with

```bash
export COMPOSE_FILE=docker-compose.yml:docker-compose.monitoring.yml COMPOSE_PROFILES=linux
```

Do the same in an SSH session before running `docker compose`. Otherwise
`docker compose up -d --remove-orphans` treats the monitoring containers as orphans and deletes
them (`docker compose restart backend` and `logs` are safe either way). On Windows the
separator is `;` instead of `:`.

## Testing a change locally

```bash
cd infrastructure/app-configuration
APP_ENV=dev APP_DOMAIN=dev.edu-kasyno.online monitoring/render.sh   # renders into monitoring-config/ and validates
mkdir -p monitoring-secrets
printf "GF_SECURITY_ADMIN_USER='admin'\nGF_SECURITY_ADMIN_PASSWORD='local'\n" > monitoring-secrets/grafana.env
printf "SMTP_PASSWORD=''\n" > monitoring-secrets/alertmanager.env
COMPOSE_PROFILES=linux docker compose -f docker-compose.monitoring.yml up -d
```

Grafana is then at <http://localhost:3000>. Without the app containers, `backend` and the
`blackbox-origin` check (nginx) are down, which is expected. `monitoring-config/` and
`monitoring-secrets/` are gitignored. Stop with `docker compose -f docker-compose.monitoring.yml down`
(add `-v` to delete the data).

## Prod (Windows, x86)

The same files work on prod. A `cd-prod` workflow needs: `APP_ENV=prod`,
`APP_DOMAIN=prod.edu-kasyno.online`, `HOST_METRICS=false`, no `linux` profile,
`COMPOSE_FILE` with `;`, and the GitHub settings above in the `prod` environment.
