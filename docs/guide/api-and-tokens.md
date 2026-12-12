# API, tokens and service accounts

Scripts, backups, other programs and your own tools can use Paarvix through its REST API. All of this is in the free Community edition.

## Two kinds of token

- **Personal token**: acts as you. Make one under **Your account → API tokens** (or Ctrl+K, "Make an API token").
- **Service account token**: acts as a service account, a non-human user for one program. An admin makes service accounts under **Administration → Service accounts** (needs *Add, edit and deactivate users*), gives each a role, and makes its tokens there.

Either way a token can never do more than its owner can do right now. Every request reads the owner's current role, data-source access and row rules. Change the role and the token changes with it. Deactivate the person, or disable the service account, and its tokens stop at once.

## Making a token

- Give it a name that says what uses it, for example "Nightly backup".
- Choose when it expires: 7, 30, 90 or 365 days, or never.
- Tick **Read-only** when the program only reads. A read-only token can call `GET` routes and the few `POST` routes that only read (panel data, running a query, export, testing a connection), and nothing else.
- The token is shown **once**. Copy it then. Paarvix keeps only a SHA-256 hash of it, so nobody (not even an admin) can see it again. Lost it? Revoke it and make a new one.

The list shows each token's first characters, when it was made, when it expires, and when and from where it was last used. **Revoke** stops a token at once.

Tokens look like `pvx_` followed by 46 letters and digits. The fixed `pvx_` start lets secret scanners (for example on GitHub) spot a token pasted into code by mistake. If that happens, revoke it.

## Service accounts

- A service account has a name, a role, an optional department and description, and its own tokens. It cannot sign in with a password or Google.
- It can never be a Super Admin, and an admin cannot give it a role with permissions the admin does not have.
- Disable it to stop all its tokens; enable it again to bring them back. Remove deletes it and its tokens, unless it made dashboards or queries; then disable it instead.
- Service accounts are not shown on the Users page.

## Using the API

Send the token on every request:

```
curl -H "Authorization: Bearer pvx_..." https://your-server/api/v1/dashboards
```

- `https://your-server/api/v1/...` is the stable address. Routes listed in the documentation keep working within version 1.
- The documentation page is at `https://your-server/api/docs`, and the OpenAPI file at `/api/docs/openapi.json`, for code generators and tools like Postman. Each route says which permission it needs and whether a read-only token may call it. Set `PAARVIX_API_DOCS=off` to hide both.
- Check a token with `GET /api/v1/whoami`.

Version 1 covers:

| Area | Routes |
|---|---|
| Health | `GET /health`, `GET /whoami` |
| Search | `GET /search?q=` (dashboards, folders, saved queries) or `?tag=` |
| Dashboards | list, get, create, update, delete; panel data; export, check and import as JSON |
| Folders | list, create, rename or move, delete |
| Data sources | list (never passwords or keys), tables and columns, test the connection |
| Saved queries | list, run a saved query by id, run a query without saving |

Other routes of the web app also accept tokens but may change between releases.

## Limits and safety

- Each token may make 300 requests a minute (`PAARVIX_TOKEN_RATE_LIMIT_MAX`). Requests without a token keep the per-address limit.
- Twenty wrong tokens in a minute from one address pause that address for the rest of the minute.
- Tokens cannot reach sign-in, sessions, two-step sign-in, token or service account settings. A leaked token cannot make more tokens or change its owner's password.
- When the organisation requires two-step sign-in for administrators, an administrator's personal token is held to the same rule. Service accounts are exempt, because an administrator controls them.
