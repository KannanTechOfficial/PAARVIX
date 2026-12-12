<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
  Commercial licenses: support@kannantech.com
-->

# ClickHouse and InfluxDB

Both sources are in the free Community edition. Paarvix talks to them over plain HTTP and only reads.

## Try it locally

```sh
docker compose -f docker/timeseries/docker-compose.yml up -d
```

This starts ClickHouse (with a made-up `demo.page_visits` table) and InfluxDB 2 (with an empty `sensors` bucket). Both are on a private network, so allow them first in `.env` and restart the API:

```sh
PAARVIX_CLICKHOUSE_ALLOWED_HOSTS=localhost,127.0.0.1
PAARVIX_INFLUXDB_ALLOWED_HOSTS=localhost,127.0.0.1
```

`PAARVIX_REST_ALLOWED_HOSTS` is also honoured. Addresses on the public internet need no entry.

## ClickHouse

Data sources → New → **ClickHouse**.

- **Server address**: the HTTP port, e.g. `http://clickhouse:8123`, or `https://…:8443`.
- **Database**: optional. Leave it empty to see every database the user may read.
- **User** and **password**: the password is stored encrypted and never shown again. Use a user that may only read.

Every query is sent with `readonly=1`, so ClickHouse itself refuses writes, settings changes and table functions such as `url()` or `file()`. Paarvix also sends a 30-second time limit and a 10,000-row limit, and stops reading after 20 MB. If the user's own profile is read-only and does not let Paarvix set the limits, the query runs without them, still read-only, and Paarvix still cuts the result at 10,000 rows.

In the query editor you can use the builder (tables and columns come from `system.columns`) or SQL, with table and column suggestions. One `SELECT` or `WITH` statement is allowed.

## InfluxDB

Data sources → New → **InfluxDB**, then choose the version.

| Version | Address | Language | Sign-in |
|---|---|---|---|
| 1 | `http://influxdb:8086` | InfluxQL | none, or user name and password |
| 2 | `http://influxdb:8086` | InfluxQL (through the 1.x compatibility API; the bucket is the database) | API token, or user name and password |
| 3 | `http://influxdb:8181` | SQL or InfluxQL | API token |

Flux is not supported. On InfluxDB 2, a bucket is visible to InfluxQL when it has a database mapping, which InfluxDB creates for new buckets in recent versions; otherwise add one with `influx v1 dbrp create`.

Only `SELECT` and `SHOW` statements run (InfluxDB 3 SQL: `SELECT` and `WITH`). `SELECT … INTO` is refused. On versions 1 and 2 queries go through `GET /query`, which the server limits to reading.

Results with several series over time (for example `GROUP BY time(1m), "host"`) become one column per series, so a time series panel draws a line for each. Other results are one row per point, with the tags as columns.

The builder shows each measurement as a table. It reads the latest 10,000 points and filters and summarises them in Paarvix, with row rules applied.

## Dashboard filters and the time range

SQL and InfluxQL queries take the same placeholders as other SQL sources. Every value is sent as a query parameter, never written into the query text.

- `{{range.from}}` and `{{range.to}}`: the dashboard time range.
- `{{dept}}`: the values chosen in the filter `dept`, for `IN (…)`.
- `{{dept_set}}`, `{{date_from}}`, `{{date_to}}`: as described in [Filters and sharing](filters-and-sharing.md).

ClickHouse:

```sql
SELECT toStartOfInterval(ts, INTERVAL 5 MINUTE) AS time, department, sum(visits) AS visits
FROM demo.page_visits
WHERE ts >= {{range.from}} AND ts < {{range.to}}
GROUP BY time, department
ORDER BY time
```

InfluxQL:

```sql
SELECT mean("temperature") FROM "room" WHERE time >= {{range.from}} AND time < {{range.to}} GROUP BY time(1m), "room"
```

Raw SQL and InfluxQL cannot be narrowed by row rules, so people with a row rule on the source cannot run them; they can still use the builder.
