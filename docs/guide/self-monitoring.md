# Monitoring Paarvix itself

Paarvix can report how it is doing to Prometheus, and tells a load balancer or Docker when it is ready. All of this is in the free Community edition.

## Health checks

No sign-in needed. They show no data.

- `GET /api/health/live`: the process is answering. Use it for restarts (it never touches the database).
- `GET /api/health/ready`: the database answers too. Returns 503 when it does not, so a load balancer waits.
- `GET /api/health`: the older summary, always 200, with `status: degraded` when the database is down.

## Metrics endpoint

`GET /api/metrics` gives numbers in the Prometheus text format. It is **off by default** (answers "not found"). Turn it on in `.env` in one of two ways:

- `PAARVIX_METRICS_TOKEN=<a long random text, 16 characters or more>`: scrapers anywhere must send `Authorization: Bearer <token>`. Use this with Docker, where Prometheus runs in another container.
- `PAARVIX_METRICS=local`: only requests from this machine (127.0.0.1 or ::1). Requests through a proxy count as coming from the visitor, not from this machine.

A token shorter than 16 characters keeps the endpoint off and logs a warning.

Example Prometheus job:

```yaml
scrape_configs:
  - job_name: paarvix
    metrics_path: /api/metrics
    authorization:
      type: Bearer
      credentials: <your token>
    static_configs:
      - targets: ['paarvix.example.org']
```

## What is measured

| Metric | What it counts |
|---|---|
| `paarvix_http_requests_total{method,route,status}` | Requests answered, by route template (e.g. `/api/dashboards/:id`) and status class (`2xx`, `4xx`, ...) |
| `paarvix_http_request_duration_seconds` | Time to answer, by method and route template |
| `paarvix_queries_total{connector,kind,outcome}` | Queries sent to data sources, by connector type, kind (`builder`, `sql`, `promql`) and `ok`/`error`. Cache hits are not counted here |
| `paarvix_query_duration_seconds` | Time the source took, by connector type and kind |
| `paarvix_query_cache_lookups_total{result}` | Cache `hit`, `miss`, or `shared` (joined an identical query already running) |
| `paarvix_query_cache_bytes`, `paarvix_query_cache_entries` | Cache size |
| `paarvix_alert_evaluations_total{outcome}` | Alert checks: `ok`, `pending`, `firing`, `error` |
| `paarvix_active_sessions` | Signed-in sessions not expired or revoked |
| `process_*`, `nodejs_*` | Memory, CPU, event loop delay, garbage collection, open handles |

Labels never hold user names, ids, addresses or query text, so the number of series stays small.

## Watch it in Paarvix

Add a Prometheus data source that points at the Prometheus scraping Paarvix, then build panels with, for example:

- Requests per second: `sum(rate(paarvix_http_requests_total[5m]))`
- Slowest routes (95th percentile): `histogram_quantile(0.95, sum by (le, route) (rate(paarvix_http_request_duration_seconds_bucket[5m])))`
- Cache hit rate: `sum(rate(paarvix_query_cache_lookups_total{result="hit"}[5m])) / sum(rate(paarvix_query_cache_lookups_total[5m]))`
- Query errors: `sum by (connector) (rate(paarvix_queries_total{outcome="error"}[5m]))`
- Memory: `process_resident_memory_bytes`
