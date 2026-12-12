# SQL Server and demo data

Two more data sources. Both are in the free Community edition.

## Microsoft SQL Server (and Azure SQL)

Go to **Data sources → Add → SQL Server**.

| Field | What to enter |
|---|---|
| Host | The server name or address, e.g. `sql.college.local` or `myserver.database.windows.net` |
| Port | Usually 1433. Leave it empty if you give an instance name |
| Instance name | Only for a named instance such as `SQLEXPRESS`. SQL Server Browser must be running |
| Database, user, password | A SQL Server login. The password is stored encrypted and never shown again |
| Encrypt the connection | On by default. Azure SQL needs it |
| Trust the server certificate | Only for a self-signed certificate on your own network. Leave it off otherwise |

**Use a login that can only read.** For example:

```sql
CREATE LOGIN paarvix_reader WITH PASSWORD = '...';
CREATE USER paarvix_reader FOR LOGIN paarvix_reader;
ALTER ROLE db_datareader ADD MEMBER paarvix_reader;
```

### What Paarvix does to keep it read-only

- The query builder writes its own SQL: names in `[brackets]`, every value as a bound parameter (`@p1`), `TOP (n)` for the row limit.
- SQL you type must be a single `SELECT` or `WITH`. It is parsed with a T-SQL grammar, and words that start other statements (`INSERT`, `EXEC`, `SHUTDOWN`, `WAITFOR`, `DECLARE`, `SET`, `INTO`, `OPENROWSET`, `OPENQUERY` and more) are refused anywhere outside strings, comments and quoted names. T-SQL does not need a `;` between statements, so this check matters. Text that cannot be read is refused.
- Every query runs in a transaction that is always rolled back, stops after 30 seconds, and returns at most 10,000 rows (`SET ROWCOUNT`).
- Only tables and views the login may `SELECT` from are listed. Tables in `dbo` show by name; others as `schema.table`.
- Row rules work as on other sources: the rule is added to the `WHERE` clause. Typed SQL is not available to people with row rules.
- Dashboard filters in typed SQL (`{{department}}`, `{{range.from}}`) become `@p` parameters.

## Demo data

Go to **Data sources → Add → Demo data**. Nothing to connect. Every row is made up on the server.

- **Seed**: the same seed always gives the same numbers. Change it for another, equally repeatable set.
- **Lines in random_walk**: 1 to 10.

| Table | Columns | Follows the time range |
|---|---|---|
| `random_walk` | time, series_1 … series_n | yes |
| `sine_wave` | time, sine, cosine, noisy, daily | yes |
| `server_metrics` | time, host (web-1, web-2, db-1), up, cpu_pct, memory_pct, disk_pct, requests_per_s, latency_ms | yes |
| `service_status` | time, service, state (OK, Warning, Down), state_code | yes |
| `logs` | time, level, service, message, duration_ms | yes |
| `sales` | order_id, order_date, region, city, channel, category, product, quantity, unit_price, revenue | no: a fixed year, 2026 |

Points sit on whole steps of the dashboard time range (the step comes from the range and the panel width, at most 2,000 points a line). A value depends only on the seed and its time, so moving or zooming the range shows the same line. Filters, grouping and row rules work as on any other source.

Good for trying panels, writing docs and building templates without real data.

### Demo data showcase template

**Templates → Demo data showcase → Apply** makes a "Demo data" source (if there is none), the saved queries and one dashboard: numbers, a random walk, CPU and memory, sine waves, service states on a timeline, sales by region and category, and the latest warnings and errors. A **Host** filter narrows the server metrics. **Remove** deletes what it made, except the data source.
