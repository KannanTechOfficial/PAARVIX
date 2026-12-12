<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
-->

# Dashboards as code: JSON export and import

You can save any dashboard as a JSON file, keep it in Git, and import it on another Paarvix server.
You need the *Create and edit dashboards* permission for both. Community edition.

## Export

- **One dashboard:** open it and press the `</>` button in the header.
- **Every dashboard:** Dashboards → *Export all (JSON)*. You get one bundle file.

The file holds each dashboard's layout, panels, filters and time settings, plus the saved queries they
use. It **never** holds data source ids, hosts, user names or passwords: each data source appears only
as a placeholder with its name and type. Someone else's private query is left out (you are told), and
panels using it are skipped on import. Built-in template screens are not exported.

## Import

Dashboards → *Import*, or press Ctrl+K and choose *Import dashboards from JSON*.

1. Choose the file or paste the JSON, then *Check file*.
2. Review the dashboards and pick one of your data sources for each placeholder. Only sources of the
   same type are offered; one with the same name is chosen for you.
3. If a dashboard with the same id already exists, choose *Keep both* (imported as a new copy) or
   *Replace* (the existing dashboard is updated).

Imported queries are saved as your own private queries. New dashboards are visible to editors only until
you choose who can view them. Everything goes through the same checks as a save in the editor, so an
unsafe image or a page from a site your admin does not allow is refused.

Limits: about 900 KB per file, 200 dashboards, 1000 queries.

## YAML

The same file can be written as YAML, which is easier to read and to review in Git. Open a dashboard and
press the **YAML** button. Import accepts JSON or YAML (a file starting with `{` is read as JSON). YAML is
read with plain types only, duplicate keys and prototype keys are refused, and aliases are limited.
A data source picker filter's list of sources is not written to the file; the importing server offers
its own sources of that type.

## File format

```json
{
  "format": "paarvix-dashboards",
  "schemaVersion": 2,
  "paarvixVersion": "0.1.0-alpha.0",
  "exportedAt": "2026-11-15T10:00:00.000Z",
  "datasources": [{ "ref": "ds-1", "name": "College DB", "type": "postgres" }],
  "queries": [{ "ref": "q-1", "name": "Pass by department", "kind": "sql", "datasource": "ds-1", "spec": {}, "sql": "select ..." }],
  "dashboards": [{
    "uid": "exam-results",
    "title": "Exam results",
    "tags": ["exams"],
    "folder": "College/Exams",
    "config": { "schemaVersion": 2, "panels": [{ "id": "p1", "title": "Pass %", "queries": [{ "refId": "A", "queryId": "q-1" }], "viz": { "type": "bar" }, "x": 0, "y": 0, "w": 6, "h": 4 }] }
  }]
}
```

- `schemaVersion` is the file format version. `config.schemaVersion` is the dashboard layout version.
- `uid` is the dashboard's portable id (its address name). It decides what counts as "already exists".
- A query with only `ref`, `name` and `datasource` (no `kind`) is a link: on import it is matched to a
  saved query with that name.
- A panel lists its queries under `queries` (A, B, ...). Each is a query placeholder (`queryId`) or a query
  written in the panel (`inline: { datasource, kind, sql, spec }`, with a data source placeholder). Expressions,
  `merge` and `queryOptions` travel as they are. Version 1 files (one `queryId` per panel) are upgraded on import.
- `tags` and `folder` are optional and ignored for now.
- A plain dashboard object as the API returns it (`{ "title": ..., "config": ... }`) is also accepted;
  its panels come without queries.

For developers: the schema is `dashboardDocumentSchema` in `packages/shared/src/dashboard-io.ts`. When the
format changes, raise `DASHBOARD_FILE_VERSION` and add a step to `DOCUMENT_UPGRADES`, so older files keep
importing.

API: `POST /api/dashboards/io/export` (`{ ids?, all?, includeQueries? }`), `POST /api/dashboards/io/preview`
(`{ text }`), `POST /api/dashboards/io/import` (`{ text, datasourceMap, onClash: "copy" | "overwrite" }`).
