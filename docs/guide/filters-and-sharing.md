<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
-->
# Filters, share links and the first-run wizard

## Filters
Edit a dashboard and press **Filters**. Each filter has a label, a name (used in links and SQL) and, for builder queries, a column.

- **Date range**: presets (today, last 7/30/90 days, this/last month, this/last year) or a custom range. Ranges cover whole days.
- **Dropdown**: a fixed list (only those values are accepted) or the first column of a saved query. Can allow several values.
- **Cascading**: a query-driven dropdown can be *narrowed by* other dropdowns; changing a parent clears its children.
- **Defaults** apply when the address has no value. Values are kept in the address as `f.<name>=...`, so a filtered view can be bookmarked or opened on a TV (the TV button carries them).

How queries receive values — always as bound parameters, never pasted into SQL:
- Builder queries: every panel whose table has the filter's column gets one more condition.
- SQL queries: `{{name}}` expands to the chosen values (`IN ({{name}})`), `{{name_set}}` is true when something is chosen, `{{name_from}}` / `{{name_to}}` are the first day and the day after the last. Example: `WHERE (NOT {{dept_set}} OR department IN ({{dept}})) AND day >= {{period_from}} AND day < {{period_to}}`. In the SQL editor every placeholder counts as "nothing chosen".
- Row rules are applied after filters, exactly as before. SQL queries remain refused for people with row rules.

## Share links
Press the share button on a dashboard (needs *Create and edit dashboards*).
- Runs as **you** (your row rules apply) or as a **role** (a role with row rules shows no rows, since a link has no person).
- Optional password (Argon2id; a correct password opens the link for 12 hours in that browser tab), optional expiry, revoke at any time.
- The full link is shown once. Paarvix stores only its SHA-256 hash.
- Embedding: list allowed sites (e.g. `https://college.example.edu`). The share page tells the server which site frames it; any other site, or one hiding its address, is refused. Links without sites may not be framed.
- A link stops working when revoked, expired, or when its maker is deactivated or loses dashboard editing.
- Rate limits: 240 requests a minute per address per link; 10 password tries per 15 minutes.

## First-run wizard
After creating the admin account, `/welcome` offers: **Try the sample College dashboard** (an invented workbook — results, attendance, fees — imported like any Excel file, with saved queries and a ready dashboard with filters), **Upload Excel** or **Connect a database**. Every name in the sample ("Sample Student 001", register numbers starting `DEMO`) is fake.
