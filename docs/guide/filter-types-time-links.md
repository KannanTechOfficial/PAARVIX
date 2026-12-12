<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
-->
# More filter types, time zones, financial year and links

## Filter types
Edit a dashboard, press **Filters**, choose a kind and press **Add filter**.

| Kind | What the viewer sees | In SQL |
|---|---|---|
| Date range | Presets, including this and last financial year and quarter (April to March) | `{{name_from}}`, `{{name_to}}` |
| Dropdown | Fixed list or a saved query's first column | `IN ({{name}})`, `{{name_set}}` |
| Text box | A box to type into | `{{name}}` (one value) |
| Constant | Nothing: the value is fixed by the author | `{{name}}` |
| Interval | 1m, 5m, 1h… and Auto | `{{name}}` (e.g. `5m`), `{{name_seconds}}` (e.g. `300`) |
| Data source picker | A list of sources of one type | not written in SQL: the panel runs on the chosen source |
| Ad hoc conditions | Column, comparison, value, added one by one | `WHERE {{name}}` |

Dropdowns can also:
- **Offer "All"**. With no custom value, "All" narrows nothing (`{{name_set}}` is false). With a custom value such as `%`, `{{name}}` becomes that value.
- **Keep choices matching** a regular expression (query-driven lists). A part in brackets becomes the choice: `^dept-(.*)$` turns `dept-CSE` into `CSE`.
- **Sort** choices A to Z, Z to A, or by number.

### Ad hoc conditions
List the columns viewers may filter on. A viewer then adds conditions such as `department = CSE` or `year ≥ 2`.
- Only columns on your list can be named. Every value is sent as a bound parameter; nothing a viewer types is written into SQL.
- SQL: write `WHERE {{name}}` (or `AND {{name}}`). With no conditions it becomes `1=1`.
- Builder queries: each condition is added when the table has that column.
- PromQL: write `metric{job="x",{{name}}}`. Only equals, not equals and contains work for labels.

### Data source picker
Choose the type (for example PostgreSQL). Every panel whose saved query uses that type then runs on the source the viewer picks; "As saved" keeps each query's own source. Only sources of that type that the author may use are offered, and each source's row rules still apply.

## Built-ins
Any SQL query on a dashboard may use these. Each becomes a bound parameter.

| Built-in | Value |
|---|---|
| `{{range.from}}`, `{{range.to}}` | The time range |
| `{{range.interval}}`, `{{range.interval_seconds}}` | A step that suits the range and panel width, e.g. `5m` / `300` |
| `{{dashboard.name}}` | The dashboard's title |
| `{{user.name}}`, `{{user.login}}` | The viewer's name and email |

## Time zone, week start and financial year
In dashboard settings, with the time picker on:
- **Time zone**: each viewer's own, UTC, or a chosen zone. On a browser set to India time the editor suggests Asia/Kolkata.
- **Week starts on**: Monday, Sunday or Saturday, for "This week" and "Last week".

The time picker offers calendar ranges: today, yesterday, this/last week, this/last month, this/last financial quarter and this/last financial year. The financial year runs 1 April to 31 March and is shown as, for example, FY 2026-27. Quarters are Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.

## Links
- **Dashboard links** (dashboard settings): a menu of every dashboard with a tag, or an address. Tick *Keep the time range* or *Keep the filters* to carry them along. Addresses must start with https://, http:// or / (a page in Paarvix).
- **Panel settings → Description and links**: a description shown beside the title (point at or tap the i), links in the panel header, and a transparent background.

## One panel on its own
Press the expand button on a panel. The address gets `?view=…`, so it can be bookmarked. Esc or the button goes back.

## Repeat a section
In dashboard settings, beside a section's name, choose *Once per …* and a multi-choice dropdown. The section is drawn once per chosen value, each narrowed to that value.
