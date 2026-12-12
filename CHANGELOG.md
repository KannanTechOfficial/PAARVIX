# Changelog

All notable changes to Paarvix will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The database is now upgraded with reviewed SQL migrations (`apps/api/prisma/migrations`) instead of `prisma db push`. Upgrades never drop data on their own; the old `--accept-data-loss` in Docker and install.sh is gone. Existing installs are recognised and carried over automatically. See docs/adr/0004-database-migrations.md.

### Added

- ClickHouse and InfluxDB data sources, over plain HTTP with no new dependency. ClickHouse: HTTP interface (8123/8443), every query with `readonly=1`, a 30-second limit, 10,000 rows and 20 MB; builder queries compiled with typed query parameters; SQL editor with table and column suggestions. InfluxDB 1 and 2 (InfluxQL through `GET /query`) and 3 (SQL or InfluxQL); only SELECT and SHOW, never `INTO`; grouped series become one column each for time series panels; the builder reads a measurement's latest points and applies row rules in memory. Both take `{{range.from}}`, `{{range.to}}` and dashboard filter placeholders as bound parameters. Private addresses need `PAARVIX_CLICKHOUSE_ALLOWED_HOSTS` or `PAARVIX_INFLUXDB_ALLOWED_HOSTS`. Passwords and tokens are stored encrypted. Flux is not supported. Example: `docker/timeseries`. Guide: docs/guide/clickhouse-and-influxdb.md. Community.
- Dashboard snapshots: a frozen copy of a dashboard with the rows each panel showed. Take one from the dashboard header or Ctrl+K with the filters and time range in force; the server runs each panel as the person taking it (row rules applied) and keeps only rows and column names, never queries, SQL, data sources or data links. Keep it 1 hour, 1 day, 7 days or until deleted; ended snapshots are removed every 15 minutes. Limits: 5,000 rows per panel, 5 MB per snapshot, 50 per dashboard. A new *Snapshots* page lists and deletes them. Snapshots are shared outside through the existing share links (password, end date, embed sites, revoke); such a link shows only the frozen rows and ends with its snapshot. Migration `20261212000100_dashboard_snapshots` adds one table and one nullable column on `share_links`. Guide: docs/guide/snapshots.md. Community.
- Microsoft SQL Server and Azure SQL data source. Query builder (TOP, [bracketed] names, @p parameters, row rules in the WHERE clause), typed SQL with dashboard filters, schema discovery limited to what the login may read, TLS on by default with an option to trust a self-signed certificate, named instances, 30-second limit and 10,000-row cap. Typed SQL must be one SELECT or WITH: parsed with a T-SQL grammar, statement words such as EXEC, SHUTDOWN, WAITFOR and OPENROWSET refused outside strings and comments, and every query run in a transaction that is rolled back. New dependency: `mssql` (MIT, with `tedious`; all MIT or BSD), loaded only when a SQL Server source is used. Community.
- Demo data source: no setup, made up on the server. Tables random_walk, sine_wave, server_metrics, service_status, logs (all following the dashboard time range and step) and a fixed year of sales. The same seed always gives the same numbers, and a point keeps its value when the range moves. New template *Demo data showcase*. Guide: docs/guide/sql-server-and-demo-data.md. Community.
- Builder queries now receive the dashboard time range, for sources whose rows follow time (demo data); other sources ignore it.
- Query result cache. Each data source has a keep time (Off by default, 30 s to 1 h) on the Data sources page; dashboards, share links and filter dropdowns reuse answers for that long, while the query editor and alerts always ask the source. Access and row rules are checked first, and the cache key holds the source, query, bound values, time range, filters, role, tenant and the person's effective row filters, so people with different row rules never share an answer. Identical queries running at once go to the source once. Re-uploading, syncing, deleting, changing the keep time or row rules drops that source's answers; *Settings → Query cache* shows the size and has *Clear cache*. A panel can be set to *Always fresh*, and cached panels say "Saved answer from hh:mm". In-memory LRU with a byte budget (`PAARVIX_QUERY_CACHE_MB`, default 64), behind a store interface so Redis can plug in later. Migration `20261212000600_query_cache` adds one column. Guide: docs/guide/query-cache.md. Community.
- Self-monitoring: `/api/metrics` in the Prometheus format (HTTP requests and timings by route template, queries by connector type, cache hits and size, alert evaluations, active sessions, Node process metrics). Off by default; turn on with `PAARVIX_METRICS_TOKEN` (bearer token) or `PAARVIX_METRICS=local`. New `/api/health/live` and `/api/health/ready` (503 when the database is down). New dependency: prom-client (Apache-2.0). Guide: docs/guide/self-monitoring.md. Community.
- Service accounts, API tokens and a documented REST API. People make personal tokens under Your account; admins make service accounts (non-human users with a role, so data access and row rules apply; they never sign in, can be disabled, never Super Admin) under Administration → Service accounts. Tokens start with `pvx_` for secret scanners, are shown once and stored only as a SHA-256 hash, have a name, an optional expiry, last-used time and address, and can be revoked or made read-only. `Authorization: Bearer pvx_...` acts as the owner with their current role, so a token never does more than its owner; tokens cannot reach sign-in, session, two-step or token settings. 300 requests a minute per token. `/api/v1/...` is the stable address; documentation (OpenAPI, via @nestjs/swagger) at `/api/docs` and `/api/docs/openapi.json` lists dashboards, folders, data sources, saved queries, search and health with the permission each needs. New routes: `GET /api/search`, `POST /api/saved-queries/<id>/run`, `GET /api/whoami`. Ctrl+K has "Make an API token" and "Open the API documentation". Migration `20261212000300_api_tokens` adds two columns and one table. Guide: docs/guide/api-and-tokens.md. Community.
- Teams and folder permissions. Administration → Teams: create, rename and delete teams, set an optional team email, add and remove members, and make members team admins, who manage their own team without any role permission. New permissions *See teams* (`teams:read`) and *Manage teams* (`teams:write`). Teams can be given access wherever roles can: who may view a dashboard, folder access, and data access per source (Administration → Data access; members still need a role that may run queries). Folders now take a list of roles, teams and people, each with View, Edit (add, change and delete dashboards and sub-folders) or Admin (also rename, move, delete the folder and change its list). Sub-folders and dashboards inherit; the highest level wins. The server checks the level on every request. People with *Create and edit dashboards* still manage everything, and existing role grants keep working. Row rules are unchanged. Ctrl+K lists Teams and "New team". Migration `20261212000200_teams_permissions` adds five tables. Guide: docs/guide/teams-and-folder-permissions.md. Community.
- Playlists and TV/kiosk mode. A playlist rotates dashboards full screen: items are a dashboard, every dashboard with a tag, or every dashboard in a folder (with sub-folders), in order, with a playlist time of 10 s to 1 h and an optional time per item. Play mode has no menu, a progress bar, "n of total", pause, next/previous, Esc to leave (keys and buttons), wake lock, panel refresh every minute and a fresh list every five minutes; it works on a 4K TV and a phone. The play link (`/play/<id>`) is for signed-in people only; the server resolves the playlist for each person and skips dashboards they may not open. Viewers can play but do not see the items. `?kiosk=1` hides the menu and bars on a single dashboard (Esc leaves). Ctrl+K lists "Play: *name*" and "New playlist". Migration `20261115180000_playlists` adds one table. Playlists are not in dashboard JSON export. Guide: docs/guide/playlists-and-kiosk.md. Community.
- Dashboards as code: export a dashboard (button in the dashboard header) or every dashboard at once (Dashboards → *Export all*) as a versioned JSON file (`format: paarvix-dashboards`, `schemaVersion`, `paarvixVersion`), with the saved queries it uses. Data sources appear only as name and type placeholders, never connection details or passwords; other people's private queries are left out. Import from Dashboards → *Import* or Ctrl+K: choose or paste a file, check it, map each data source to one of yours, and keep both or replace on an id clash. Files are checked with a shared zod schema (size limit, no prototype keys, known panel types, every placeholder resolved) and then saved through the normal dashboard and query checks. Older file versions are upgraded by `upgradeDashboardDocument`; a plain dashboard object is accepted too. Optional `tags` and `folder` fields are kept in the format and ignored for now. Needs *Create and edit dashboards*. Community. Guide: docs/guide/dashboard-import-export.md.

- Dashboard folders, tags and stars. Folders nest up to five levels; create, rename, move and delete them (a folder with anything in it is deleted only after choosing where its contents go). Roles on a folder may view every dashboard inside it, checked by the server on every request. Dashboards take free-text tags; the list is searchable by name, description and tag and filters by folder, tag and Starred, all kept in the address. Stars are stored on the server per person (stars kept in a browser before are moved over once) and shown in a Starred section. Ctrl+K lists folders, tags and Starred; the dashboard list panel can filter by folder and real tags. Migration `20261115120000_dashboard_folders_tags_stars` adds only. Guide: docs/guide/folders-tags-stars.md. Community.
- Panel depth: five new panels (time series, bar gauge, state timeline, status history, dashboard list); field settings for every chart (unit, decimals, min/max, display name, colour scheme) with overrides by column name, pattern or type; value mappings (exact, range, pattern, empty) shown as words and colours in numbers, tables, gauges and state panels; data links on charts and table cells with safely encoded placeholders; table cell styles, footer totals and column order, width and hiding; legend as list or table with last/average/min/max/total; tooltip modes and a shared crosshair across time charts; repeat a panel for each value of a multi-choice filter. Options sit under "More options" in the panel editor and are checked by the server on save. Community.
- Server monitoring. New Prometheus connector (works with Prometheus, VictoriaMetrics, Thanos and Mimir) over the HTTP API with no new dependency: range and instant queries, the step chosen from the time range and panel width, metric and label discovery, basic or bearer sign-in stored encrypted, and the same private-network guard as REST sources (allow LAN servers with `PAARVIX_PROMETHEUS_ALLOWED_HOSTS`). Range results are one series per label set, drawn by line and area panels; instant results are one row per label set for tables, numbers and filters, with optional extra columns joined on a label. Community.
- PromQL in the query editor: colours and suggestions of metric names, label names and label values in Monaco, and a metric picker (metric, label filters, rate/average/total by a label). `{{server}}`-style dashboard filters become escaped regular expressions, and `{{range.window}}` a rate window that suits the step.
- Dashboard time range: last 15 minutes, hour, 6 hours, 24 hours, 7 days or a custom window, and auto-refresh (10 s to 5 min), kept in the address (`t`, `refresh`) and passed to the TV view. Turned on per dashboard. SQL queries can use `{{range.from}}` and `{{range.to}}`.
- Website checks (new page): each address checked on its own timer for status, response time and certificate expiry, kept 30 days in the app database, and readable as a "Website checks" data source.
- Templates: *Server overview* (one server, chosen from a dropdown filled from Prometheus), *Server fleet* (every server with CPU, memory and disk colour warnings; a row opens its overview) and *Website uptime*. Based on standard node_exporter metric names. Each comes with ready alert rules, switched off until you turn them on: server down, CPU above 90% for 5 minutes, disk above 90%, website down, certificate expiring within 14 days.
- Alerts: a "for N minutes" waiting period (shown as *Waiting*), and checks as often as every minute.
- `docker/monitoring/`: Prometheus plus node_exporter to try server monitoring locally. Guide: docs/guide/server-monitoring.md.
- Two-step sign-in with an authenticator app: QR code or typed key, ten one-time recovery codes, a code asked after the password and after Google, a 15-minute pause after five wrong codes. Admins can reset it for a person; a Super Admin can require it for administrators. Community.
- `paarvix` command line (`packages/cli`): `backup` (database and uploads in one timestamped .tar.gz with manifest and checksums, optional passphrase encryption), `restore`, `list`, `migrate`, `create-admin`, `reset-password`. See `docs/guide/admin-cli-and-security.md`.
- Tamil: every screen text now has a plain Tamil translation. CI fails if a text is missing in Tamil. All dates show as DD-MM-YYYY.
- Dashboard filters: date ranges (presets such as last 30 days, or custom), dropdowns from a fixed list or a saved query, multi-select, defaults, and cascading filters. Values live in the address (`f.<name>`), work on phone (folded behind one button) and TV (shown as a summary line), and reach queries only as bound parameters. SQL queries use `{{name}}`, `{{name_set}}`, `{{name_from}}`, `{{name_to}}`. See docs/guide/filters-and-sharing.md.
- Share links: public, password-protected (Argon2id), expiring, revocable, with an iframe snippet for allow-listed sites. A link runs as its maker or a chosen role, row rules still apply, and it is rate-limited.
- First-run wizard after admin setup: one-click sample College dashboard (invented results, attendance and fees), upload Excel, or connect a database.
- CSV upload connector: finds the separator, encoding and header row by itself, understands DD-MM-YYYY dates and Indian number grouping, and replaces data in one step on re-upload.
- SQLite connector (better-sqlite3): upload a database file or open one on the server in folders an administrator allows. Always read-only, with a 30-second limit per query in its own process and a 10,000-row cap; raw SQL is checked by the parser and by SQLite itself.
- REST API and pasted JSON connectors: GET/POST, headers, bearer, basic or API-key authentication (stored encrypted), a JSONPath-style rows path, page/offset/cursor pagination and response size limits. Private, loopback and link-local addresses are refused after DNS resolution unless listed in `PAARVIX_REST_ALLOWED_HOSTS`.
- Email alerts: rules on saved queries (threshold, % change, no data), every few minutes or on a cron schedule, recipients, cooldown, "back to normal" emails and history. Each rule runs with its owner's access and row rules. Super Admins set the mail server (encrypted password) and send a test email from the Alerts page. Runs in the API with no Redis. New permission *Create email alerts on saved queries* (Admin, Editor and Analyst by default). Community edition. MIT-0 (nodemailer) added to the allowed licences.
- Queries page: build a query step by step (columns, filters, summarise, sort, limit) or write SQL in the Monaco editor with table and column suggestions. Results show as a table with Indian number grouping and DD-MM-YYYY dates, or as a bar, line or pie chart, and download as CSV.
- Saved queries, private by default and shareable with everyone who can use the source, and a private list of each person's last 50 runs.
- Super Admin panel: users, roles with a role editor, per-source data access, plugins, organisation settings and a theme. The menu shows only what each person may open.
- Google sign-in for people an administrator has added.
- Dashboards: drag-and-drop panels from saved queries (number, bar, line, pie, table, text), chosen roles per dashboard, and previews as any role or person. Viewers never send queries; the server runs each panel's saved query.
- New dashboard viewer, composed for each device instead of one grid of boxes. Panels have a role (headline, main chart, supporting chart, detail table, note) and sit in sections. Laptop: frameless headline numbers with change and trend line, sticky section navigation. Phone: an app with a top bar, two-column headlines, bottom section tabs, swipe between sections, pull to refresh, tables in a bottom sheet. TV: `/tv/<id>`, dark, large type, one section per screen on rotation, clock, stale-data warning, screen kept awake.
- New look across the app. Light: quiet neutral sidebar with the Paarvix mark, soft rounded surfaces and shadows, a segmented section control. Dark: near-black with lifted surfaces and a brighter brand blue. Headline numbers sit on tiles, and their change is green or red by meaning: each headline says whether a rise is good or bad news. The theme follows the device until someone chooses. New split-screen sign-in page.
- Brand fonts (Inter, Poppins, JetBrains Mono) are bundled and served by Paarvix itself, so they also work offline. Fonts are licensed OFL-1.1, now allowed for font files only.
- Dashboards feel native: headline numbers count up on first load, panels arrive in a short cascade, buttons respond to presses, a phone's large title collapses into the top bar, the detail sheet can be dragged down to close, and Android phones give a light tap on tab changes. All motion is off when the device asks for reduced motion.
- Paarvix can be installed as an app (manifest, icons, service worker that never caches API data). Panel results are kept on the device for weak connections and deleted at sign-out.
- Dashboards saved in the old format are upgraded automatically on load and on the next save.
- Home dashboard per role or person, with an option to show only that dashboard and no menu.
- Row rules: each person sees only their own rows (for example a student's own record, or an HOD's own department), enforced on the server for every dashboard, query and preview.
- `./dev.sh` runs Paarvix on a laptop with live reload, using only Paarvix's own database container.
- New panel types: area (stacked or not), donut, gauge with coloured threshold bands, heatmap, image (https address or upload, description required) and embedded web page. Bar charts can be grouped, stacked or horizontal; bar, line and area charts take more value columns as extra series. See `docs/guide/panels.md`.
- Panel options for numbers (short lakh and crore, or full Indian grouping, with ₹ or other units), a colour-blind-safe palette, and thresholds that colour headline values, bars, gauges, heatmap cells, table cells and line guides.
- Pie panels are now a full pie; the previous ring look is the new donut panel.
- Embedded web pages only from sites an admin lists under Settings, https only, sandboxed, checked on save and again when shown.
- Downloads per panel: PNG picture, CSV and Excel (XLSX), plus the whole dashboard as one PNG. Built in the browser from the rows the viewer was shown, so row rules always apply. The Excel library loads only when used.
- Every chart has a table view for screen readers and a spoken one-line summary; export menus and the table toggle work from the keyboard.
- Command palette (Ctrl/Cmd+K): open dashboards and saved queries, start a new dashboard or query, switch theme and language, go to any page you may open. Fuzzy search, arrow keys and Enter.
- Undo and redo in the dashboard editor (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y, and header buttons).
- The interface language (English or Tamil) can be switched from the command palette and is remembered on the device; otherwise it follows the person's language.

### Editions

- Paarvix now has three editions: Community (free for ever), Pro and Enterprise (see `docs/editions.md`, ADR 0003). Custom roles, per-source access, theme and row rules stay in Community.
- New *Licence* page in Administration: shows the edition this server runs and what each edition includes, and lets a Super Admin paste a licence key. Keys are checked on the server with no internet; `PAARVIX_LICENSE` and `PAARVIX_LICENSE_FILE` also work. An expired licence keeps paid features for 30 days; Community features and data are never locked.
- Extension points for optional modules, and a CI check that keeps Community features free and paid code out of this repository.

### Fixed

- CI secret scan: a made-up 12-digit register number in help text looked like an Aadhaar number. The example is now `23CS001`.

- Sign out now really signs out. Before, the login page could open before the server had deleted the session cookie, and signed the person straight back in.
- After Google sign-in, people land on their home dashboard. The Sign in button no longer stays on "Loading" if the next page cannot open.

### Security

- Sessions are kept on the server (ADR 0002). Signing out ends the session itself, so a copied cookie or token stops working at once. Each renewal uses a one-time token; an old one replayed ends the session. A password reset or deactivation signs the person out everywhere immediately, not after 15 minutes. Sessions end after 7 days unused and 30 days at most (`JWT_REFRESH_EXPIRY`, `SESSION_MAX_AGE`). Everyone signs in once more after this update.
- New *Your account* page (click your name in the menu) lists signed-in devices, and lets you sign out any one of them or all the others. Administrators can *Sign out everywhere* for a person from Users, for example after a lost phone.
- Every API route now names the permission it needs; a route without one is refused.
- SQL is parsed before it runs (PostgreSQL, MySQL, MariaDB). Only one read-only SELECT is accepted, and text that cannot be parsed is refused.
- Sessions renew silently from an httpOnly cookie; the access token is no longer kept in browser storage.
- Five wrong passwords for one account from one address pause sign-in there for 15 minutes. Sign-in no longer reveals which emails have accounts.
- Resetting a password or deactivating a user ends their open sessions.
- The Docker API port now listens on the local machine only.

- The API refuses to start with a missing, short or default signing secret. Docker now uses the secrets the installer creates, instead of fixed values.
- The Docker database port is now reachable only from the same machine.

### Changed

- Paarvix now starts empty: dashboards appear only after an admin applies a template, and can be removed from Templates.
- College data routes now require login and an applied template.
- All data now comes from connected data sources: bundled college data and the simulated infrastructure dashboard are removed.
- Login page no longer shows or pre-fills admin credentials.
- Data source passwords are encrypted and never returned by the API.

### Added

- Connect Excel files, Google Sheets and MySQL or MariaDB databases. Spreadsheets are imported into Paarvix, and databases are read live.
- A preview of each source's tables, columns and first rows.
- Indian number and date formats are understood during import, and codes, phone numbers and long IDs stay exact.
- User guides in `docs/guide/`, and a roadmap in `docs/roadmap.md`.
- CI secret scan across full history, and a license check that can fail the build. `elkjs@0.11.1` (EPL-2.0) is an exact-version exception, because it arrives only through Prisma Studio.
- CI scan rules for Aadhaar numbers, Indian mobile numbers and passwords written in code.
- PostgreSQL connection testing and read-only queries.
- Data Sources page. See `docs/college-data-source.md`.

### Added
- Initial monorepo scaffold (P0 Foundation)
- Root workspace with npm workspaces
- NestJS + Fastify API skeleton (`apps/api`)
- Angular SPA skeleton (`apps/web`)
- Shared types package (`packages/shared`)
- Docker Compose setup (PostgreSQL + API + Web)
- GitHub Actions CI (lint, test, build, license check)
- Legal files (LICENSE, CONTRIBUTING, SECURITY, etc.)
- AGPL v3.0 licensing
