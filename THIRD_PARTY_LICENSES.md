# Third-Party Licenses

This file lists the licenses of third-party dependencies used by Paarvix.

> This file is auto-generated. Run `npm run licenses` to update.

## Allowed Licenses

- MIT
- Apache-2.0
- BSD-2-Clause
- BSD-3-Clause
- ISC
- MPL-2.0
- AGPL-3.0 (compatible)
- OFL-1.1 (SIL Open Font License), for font files only

## Forbidden Licenses

- Proprietary
- Non-commercial
- SSPL
- BSL
- Unknown

## Dependencies added by data connectors

| Package | License | Used for |
|---|---|---|
| mysql2 | MIT | MySQL and MariaDB connector |
| mssql (with tedious) | MIT | SQL Server and Azure SQL connector (its dependency tree is MIT and BSD-3-Clause) |
| exceljs | MIT | Reading .xlsx files for Excel and Google Sheets sources (its dependency tree is MIT, ISC, BSD, Apache-2.0 and public domain) |
| prom-client | Apache-2.0 | Prometheus metrics at /api/metrics (its dependency tdigest and bintrees are MIT, @opentelemetry/api is Apache-2.0) |

---

*Last updated: 2026-10-31*

## Fonts

Bundled with the web app and served from Paarvix itself (no external font service), licensed under the SIL Open Font License 1.1:

- Inter: `@fontsource-variable/inter` (Rasmus Andersson)
- Poppins: `@fontsource/poppins` (Indian Type Foundry)
- JetBrains Mono: `@fontsource-variable/jetbrains-mono` (JetBrains)
