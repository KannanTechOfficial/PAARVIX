# Panel queries, expressions and the query inspector

A panel can show more than one query, work things out from the results, and look at its own time window.
All of this is in the free Community edition.

## Several queries in one panel

Edit a dashboard, select a panel and look under **Queries**.

- Each query has a letter: A, B, C... **Add query** adds the next one (up to 8).
- A query is either a **saved query** or **written in this panel** (SQL or PromQL). Writing one in the panel
  needs permission to run queries and access to that data source. The server still runs it for every viewer,
  with their row rules, exactly like a saved query. Viewers never send queries.
- Queries can use different data sources.
- **Hide** keeps a query out of the panel but still lets expressions use it.

### How results are combined

With more than one result shown, **Combining results** decides how they become one:

- **Automatic**: tables put rows one after another (or join, when a join column is set); charts use series.
- **As series**: rows are matched on the first column (usually time or a label). Every number column becomes
  a series. If two results have a column with the same name, the second gets its letter, e.g. `count (B)`.
- **Join on a column**: rows are matched on the column you name.
- **Rows one after another**: rows are simply stacked.

A result with a single value (for example a reduced total) is repeated on every row, which is handy for a
target line.

## Expressions

Under **Expressions**, **Add expression** works something out from the queries' results.
Each expression gets the next letter and can use the queries and any expression above it.

- **Math**: a formula such as `$A / $B * 100`. Worked out row by row, matching rows on the first column.
  `$A` is the first number column of A; `$A.count` or `${A.total fees}` picks a column. You can use
  `+ - * / % ^`, comparisons (`> < >= <= == !=`, giving 1 or 0), `&& || !`, and the functions
  `abs, round, ceil, floor, sqrt, ln, log10, exp, min, max, fill`. `fill($B, 0)` uses 0 where B has no value.
  Dividing by zero gives an empty value, not an error.
- **Reduce**: each number column to one value: last, first, mean, minimum, maximum, sum or count.
  Good for a headline number.
- **Resample**: a time series onto a regular interval (e.g. `5m`) over the panel's time range. Values inside one
  interval are combined (mean by default). Empty intervals can be left out, shown as a gap, shown as zero, or
  repeat the previous value. At most 10,000 points.
- **Threshold**: 1 where the value passes a test (above, below, between, outside...), else 0.

Formulas are read by a small parser written for Paarvix. Nothing in a formula is ever run as code.

## Query options

Under **Query options**:

- **Max data points**: at most this many rows are drawn (picked evenly, keeping the first and last). For
  PromQL it also sets how many points are asked for.
- **Minimum interval**: the smallest PromQL step, e.g. `1m`.
- **Panel time**: the panel looks at its own window ending at the dashboard's end, e.g. `24h` for the last day,
  whatever the dashboard's time range is.
- **Time shift**: moves the window back, e.g. `1d` for the same time yesterday.

A panel with its own time or a shift says so next to its title.

Times are written as a number and a unit: `30s`, `5m`, `24h`, `7d`.

## The query inspector

People who may run queries (editors and analysts) see a **code** button on each chart and table panel. It opens
the inspector:

- **Query**: every query as sent to the data source, with the dashboard filters and time range filled in, the
  values sent separately, how long it took, how many rows came back, and whether it came from a cache
  (when the source says so). Expressions are listed too. Connection details and passwords are never shown.
  A query on a data source you cannot use shows no text and no rows.
- **Data**: the rows of the merged result, or of any single query or expression.
- **JSON**: the whole response.
- **Download JSON** and **Download CSV**.

The inspector is not available on share links or TV walls.

## Older dashboards and files

Panels made before this change have one saved query; they keep working and show it as query A.
Dashboard files are now version 2; version 1 files are upgraded when imported.

## For developers

- Types, zod schemas, merging and options: `packages/shared/src/panel-queries.ts`.
- The parser and the four expression kinds: `packages/shared/src/expressions.ts`. Alerts can reuse
  `parseExpression` and `evaluateScalar(formula, { A: 1, B: 2 })`.
- Inspector API: `POST /api/dashboards/:id/panels/:panelId/inspect` (`{ filters }`), needs *View dashboards*
  and *Run queries and preview rows*.
