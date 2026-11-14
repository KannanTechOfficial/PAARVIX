# Admin guide: the `paarvix` command line and two-step sign-in

## The command line

Run these from the Paarvix folder. The CLI reads `DATABASE_URL` from the environment or from `.env`.

```bash
npm run build:cli          # once, after install or update
npm run paarvix -- --help  # or: node packages/cli/dist/index.js --help
```

| Command | What it does |
|---|---|
| `paarvix backup [--encrypt] [--dir backups]` | Saves the app database (all Paarvix tables, including imported sheets) and the uploads folder into one file, `paarvix-backup-YYYYMMDD-HHMMSS.tar.gz`. A `.sha256` checksum file is written next to it. |
| `paarvix list` | Lists backups, newest first, with date (DD-MM-YYYY), size and contents. |
| `paarvix restore <file> [--yes]` | Checks the checksum and every file inside, asks you to confirm, then replaces **all** current data with the backup in one transaction. If anything fails, nothing changes. |
| `paarvix migrate` | Creates or updates the database tables for this version of Paarvix. Run after an update, or before restoring into a new database. |
| `paarvix create-admin --email … --name …` | Adds a Super Admin, for example when nobody can sign in. |
| `paarvix reset-password <email> [--reset-two-step] [--activate]` | Sets a new password and signs the account out everywhere. `--reset-two-step` also turns off two-step sign-in. |

Passwords are asked for without showing them. In scripts, use `--password-stdin`.

### Encrypted backups

`--encrypt` asks for a passphrase (or set `PAARVIX_BACKUP_PASSPHRASE`). The file is then named `.tar.gz.enc`
and is encrypted with AES-256-GCM. **Without the passphrase the backup cannot be opened**, so store it apart
from the backups. Plain backups are standard `.tar.gz` files any tar tool can open; they contain student and
staff data, so keep them private either way.

### Restoring onto a new server

1. Install Paarvix and fill in `.env`.
2. `paarvix migrate`
3. Stop the API, then `paarvix restore paarvix-backup-….tar.gz`
4. Start Paarvix. Everyone signs in again.

Folders: backups go to `./backups` (`PAARVIX_BACKUP_DIR`); uploads are read from `./data/uploads`
(`PAARVIX_UPLOADS_DIR`).

## Two-step sign-in

Each person can turn it on in **My account → Two-step sign-in**: scan the QR code with an authenticator app
(Google Authenticator, Microsoft Authenticator, 2FAS…), or type the key, then enter the 6-digit code. They get
ten one-time recovery codes, shown once. After that, sign-in asks for a code after the password and after Google.

- Five wrong codes pause code checks on that account for 15 minutes.
- Turning it off needs the password and a current code.
- An administrator with *users:write* can reset it for someone who lost their phone and codes (Users page),
  or from the server: `paarvix reset-password <email> --reset-two-step`.
- A Super Admin can require it for administrators (Settings → Sign-in security). Anyone who can manage users,
  roles or settings must then set it up before the admin pages open. Turn it on for yourself first.

The secret is stored encrypted with `PAARVIX_ENCRYPTION_KEY`. Keep that key: if it changes, everyone with
two-step sign-in must have it reset.
