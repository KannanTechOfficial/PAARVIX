<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
  Commercial licenses: support@kannantech.com
-->

# Server monitoring

Everything on this page is in the free Community edition.

## Try it locally

```sh
docker compose -f docker/monitoring/docker-compose.yml up -d
```

This starts Prometheus and node_exporter on your machine. Prometheus is usually on a private network, so allow it first in `.env`:

```sh
PAARVIX_PROMETHEUS_ALLOWED_HOSTS=localhost,127.0.0.1
```

## Connect Prometheus

Data sources → New → **Prometheus**. Enter the address (for example `http://localhost:9090`) and, if needed, a user name and password or a bearer token. Sign-in details are stored encrypted. VictoriaMetrics, Thanos and Mimir work the same way.

## Write a query

In the query editor, a Prometheus source opens a PromQL editor with suggestions of metric names, labels and label values. The metric picker builds simple queries for you (metric, label filters, and rate, average or total by a label).

- **Range** queries give one series per label set, for line and area panels.
- **Instant** queries give one row per label set, for tables, numbers and filters.
- `{{server}}` inserts a dashboard filter as an escaped regular expression, e.g. `up{instance=~"{{server}}"}`.
- `{{range.window}}` is a rate window that suits the step, e.g. `rate(node_cpu_seconds_total[{{range.window}}])`.

## Time range and auto-refresh

Edit a dashboard and turn on **Show a time range picker and auto-refresh**. Viewers can then choose the last 15 minutes up to 7 days, or a custom window, and an auto-refresh from 10 seconds to 5 minutes. The choice is kept in the address (`t` and `refresh`) and passed on to the TV view. SQL queries can use `{{range.from}}` and `{{range.to}}`.

## Website checks

The **Website checks** page checks each address on its own timer for status, response time and certificate expiry. Results are kept 30 days and can be read through the "Website checks" data source. Intranet sites must be listed in `PAARVIX_UPTIME_ALLOWED_HOSTS`. Set `PAARVIX_UPTIME_SCHEDULER=off` on extra API replicas.

## Templates and alerts

Templates → **Server overview**, **Server fleet** and **Website uptime**. They use standard node_exporter metric names. Each comes with alert rules that stay switched off until you turn them on: server down, CPU above 90% for 5 minutes, disk above 90%, website down, and a certificate expiring within 14 days.

An alert can wait for a number of minutes before it fires. While it waits it shows as *Waiting*.
