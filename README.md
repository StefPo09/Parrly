# Parrly

Parrly is a group-expense tracking application for trips, roommates, couples, and friend groups. The project uses Next.js, TypeScript, and Tailwind CSS for the web app, with a Python FastAPI backend and SQLAlchemy persistence.

## Current implementation

- Deterministic expense split helpers for equal, exact, weighted/share, and percentage allocations. Amounts are represented in integer minor units.
- Zod split-input schemas reject negative amounts, empty sharer lists, invalid weights, and percentages that do not total 100 before allocation.
- Net balance calculation and greedy debt simplification in the frontend core.
- SQLAlchemy persistence models and Alembic migrations for groups, members, transactions, payers, and shares.
- Repository functions for group creation, adding/renaming members, transaction create/edit/delete, and group balance reads.
- A group dashboard with total spend, member net balances, suggested settlements, and a working “Mark as paid” action.
- Per-group terracotta, forest, cobalt, or slate accents on neutral light/dark surfaces.
- A task-first visual system with Geist typography, tabular money figures, and flat neutral panels. See [`frontend/DESIGN.md`](frontend/DESIGN.md) for UI rules.
- An expense form with single or multiple equal payers, selectable sharers, equal/exact/weighted splits, and a live remainder preview.
- Multi-currency expenses with transaction-time manual exchange-rate snapshots and currency-aware entry/formatting.
- An IndexedDB-backed offline queue with ordered replay after reconnect.
- A newest-first activity feed with transaction edit/delete controls and a manual payment-recording form.
- Shareable invite links with a group preview and account-free guest joining.
- A group Logistics section with categorized checklists, assignees and progress, pinned practical notes, member status, CSV export, and safe member removal that preserves ledger history.
- Offline queue and reconnect replay for transaction, checklist, and note mutations. Logistics creates are idempotent; stale checklist/note edits are reported as conflicts instead of silently overwriting newer changes.
- Group-scoped capability credentials for API access, one-time claiming of legacy groups, invite-link rotation, and owner-key rotation. Invite links are read-only until someone joins; joining grants group-wide editing access to that browser.
- FastAPI endpoints for protected group, member, transaction, checklist, note, split, and balance operations.

Account authentication and live exchange-rate lookup are still being built. Parrly currently uses group-scoped capability credentials instead of individual accounts: a group-owner credential is returned once at creation, and a guest who joins through an invite receives a group-scoped member credential. Credentials are stored in browser local storage and only their SHA-256 hashes are persisted by the backend. Invite links provide read-only previews and joining; joining grants group-wide editing access to that browser. Existing groups without a credential can be claimed once by someone holding the current invite; claiming rotates and invalidates that link. The limited owner/member distinction reserves invite rotation, group archive/clone, member removal, and guest-access revocation for the owner credential; members can edit shared ledger and logistics data. Parrly does not provide individual read/edit roles or account recovery. Treat access to the browser profile and invite link as access to the group.

Groups choose one restrained accent (terracotta, forest, cobalt, or slate); the rest of the interface uses neutral surfaces and follows the operating system light/dark preference. Non-base-currency expenses require a manually entered rate, saved with the transaction so later rate changes do not alter historical balances. Offline mutations are stored in browser IndexedDB and replayed in order when connectivity returns. Transactions and logistics creates use client-generated UUIDs to avoid duplicates on retry; checklist and note edits use versions to detect stale updates. The dashboard keeps a local snapshot for offline viewing.

## Project structure

```text
.
├── backend/
│   ├── alembic.ini
│   ├── app/
│   │   ├── database.py
│   │   ├── domain/             # Split and balance calculations
│   │   ├── models/             # SQLAlchemy entities and Pydantic schemas
│   │   ├── repositories/       # Atomic group, member, and transaction operations
│   │   └── routes/             # FastAPI HTTP endpoints
│   ├── migrations/             # Alembic environment and schema revisions
│   ├── requirements.txt
│   └── tests/
└── frontend/
    └── src/
        ├── app/                # Dashboard and invite onboarding routes
        ├── components/         # Expense entry and reusable UI
        ├── core/               # TypeScript split and settlement engines/tests
        └── lib/                # Frontend API client
```

## Run locally

### Backend

Requirements: Python 3.10 or newer and the Python launcher (`py`). Choose the instructions for your terminal.

#### PowerShell

Open PowerShell in the repository root and run:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
py -m alembic upgrade head
py -m uvicorn app.main:app --reload --port 8000
```

#### Git Bash

Open Git Bash in the repository root and run:

```bash
cd backend
py -m venv .venv
source .venv/Scripts/activate
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

In Git Bash, activate the environment with `source .venv/Scripts/activate`—the `.\.venv\Scripts\Activate.ps1` command is PowerShell-only.

Keep the terminal open while the server runs. Open `http://127.0.0.1:8001/health`; it should return `{"status":"ok"}`. Open `/ready` to verify the database and core schema are available. Use the same address with `/docs` for the interactive API docs. Port `8001` avoids Windows denying access to port `8000`; if it is also unavailable, choose another port such as `8080` and use that port in the URL.

Do not run `python run.py`—there is no `run.py` in this project. Start the server with the `python -m uvicorn app.main:app ...` command above.

If PowerShell blocks virtual-environment activation, skip activation and run the commands using the venv's Python explicitly:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

The default SQLite database is `backend/parrly.db` (the working directory must be `backend` when running migrations or the server). For the PowerShell command above, the health check is at `http://localhost:8000/health`; readiness is at `http://localhost:8000/ready`; interactive API documentation is at `http://localhost:8000/docs`.

### Frontend

To use the UI, open a second PowerShell terminal in the repository root and run:

```powershell
cd frontend
npm install
npm run dev
```

Open the URL printed by `npm run dev` (usually `http://localhost:3000`; Next.js may use `3001` if `3000` is busy). The frontend proxies `/api` requests through Next.js to `http://127.0.0.1:8001` by default, avoiding browser cross-origin access to the backend. If you run the PowerShell backend on port `8000` or choose another port, set `PARRLY_API_URL` in the frontend terminal before starting Next.js: in Git Bash, `export PARRLY_API_URL="http://127.0.0.1:8000"`; in PowerShell, `$env:PARRLY_API_URL = "http://127.0.0.1:8000"`. Restart `npm run dev` after changing this setting.

## Data model

The Alembic migrations create:

- **Groups**, with a base currency, share token, and selected accent color.
- **Members**, which may be linked to a claimed user or remain unclaimed when added manually, by invite, or through a group link. Link-joined members receive a group-scoped access credential; the database stores only its hash.
- **Transactions**, with type (`expense`, `transfer`, or `income`), amount in the transaction currency's minor units, currency, date, exchange-rate snapshot relative to the group base currency, a flag identifying manually overridden rates, and an optional unique client-generated UUID for idempotent retries.
- **Transaction payers** and **transaction shares**, which support multiple payers and participants.
- **Checklist items** and **group notes**, scoped to a group. Checklist and note mutations support idempotent client IDs and optimistic versions for conflict detection.
- **Group and member access hashes**, which authorize group-scoped API requests without storing the raw bearer credentials. The creator credential can manage invites and group lifecycle; joined-member credentials allow shared editing.

The repository validates that payer allocations and shares each total the transaction amount and belong to the same group. Group balance reads convert allocations with the saved exchange-rate snapshot and return integer minor units in the group's base currency. For non-base expenses, the expense form accepts a manual rate expressed as one transaction-currency unit to group-base units; Parrly does not fetch rates. Members with transaction history cannot be deleted; there is no member-delete endpoint, so old allocations remain attached to their original member. The dashboard persists the current group ID and latest group snapshot in browser local storage. The group’s invite token is used in `/join/<token>` links; invitees can preview the group and join under a display name without an account. Invitees can read the group preview before joining; a successful join returns a group-scoped editing credential. Credentials are stored in browser local storage, so anyone with access to that browser profile can use the credential. Group-wide editing remains shared among members; account login and individual read/edit roles are not implemented. The creator can revoke a link-joined member’s credential without deleting their ledger history.

## Current product-scope decisions

Keep account-free, group-scoped capabilities and owner/member permissions; do not add personal accounts or per-member viewer roles until recovery or individual access is a confirmed requirement. Keep exchange rates manually entered and saved with each transaction; do not make expense entry depend on a rate provider. See [identity and member access](docs/identity-access-options.md) and [exchange-rate integration](docs/exchange-rate-options.md) for the decisions, trade-offs, and conditions for revisiting them.

## Tests and checks

Run the backend tests:

```powershell
cd backend
py -m pytest
```

Run the frontend core unit tests from the frontend directory:

```powershell
cd frontend
npm ci
npm run test:unit
```

The backend tests include API integration flows for group creation, members, expenses, settlements, checklist/notes, access control, and zeroed balances after recording payment. The frontend sync tests exercise IndexedDB replay and keep permanent client errors blocked until the user explicitly discards the failed change.

The optional PostgreSQL integration test runs against a disposable database after migrations. Set `DATABASE_URL` to a test database whose name ends in `_test`, apply migrations, then enable the guard and run the test:

```powershell
cd backend
$env:DATABASE_URL = "postgresql+psycopg://postgres:postgres@localhost:5432/parrly_test"
$env:PARRLY_RUN_POSTGRES_INTEGRATION = "1"
py -m alembic upgrade head
py -m pytest tests/test_postgres_integration.py
```

The test refuses database names not ending in `_test` and deletes only the group it creates.

On GitHub pushes and pull requests, Actions runs the backend suite against PostgreSQL 16 after applying migrations. Its frontend job runs lint, type-checking, unit tests, the production build, and the Playwright browser flow.

Run the mobile browser workflow and keyboard-dialog checks (install the browser once if needed):

```powershell
cd frontend
npx playwright install chromium
npm run test:e2e
```

The browser test covers group setup, member management, offline checklist replay, the credential header, mobile layout interactions, and keyboard dismissal of expense/payment dialogs.

Run the frontend production build:

```powershell
cd frontend
npm run build
```

To apply future database revisions, run `py -m alembic upgrade head` from `backend/`.

## Production operations

For production, use a managed PostgreSQL database and set `DATABASE_URL` to a SQLAlchemy URL such as `postgresql+psycopg://user:password@host:5432/parrly`. Install backend dependencies from `requirements.txt`, run migrations once as a deployment step with `py -m alembic upgrade head`, then run Uvicorn behind a TLS-terminating reverse proxy (for example, `py -m uvicorn app.main:app --host 0.0.0.0 --port 8000`) without `--reload`. Keep database credentials in the hosting platform's secret manager; do not put real credentials in source control or checked-in environment files.

Set `PARRLY_ENVIRONMENT=production` and `PARRLY_ALLOWED_ORIGINS` to a comma-separated allowlist of the deployed web origins (for example, `https://parrly.example`). Production startup fails if the allowlist is missing. The local development origins and localhost port fallback are enabled only outside production. Configure the frontend's `PARRLY_API_URL` to the backend address reachable by the Next.js server. `/health` is a liveness check; `/ready` checks database access and that the core group schema exists.

Back up the database on a schedule, retain encrypted copies outside the application host, and test restoration before relying on backups. For PostgreSQL, use the platform's managed backup service or `pg_dump`/`pg_restore`. For local SQLite development, stop the backend and create a consistent backup from `backend/`:

```powershell
py scripts\backup_sqlite.py parrly.db backups\parrly-backup.db
```

The script uses SQLite's online backup API and validates the resulting file. To restore, stop the backend, preserve the current database, replace `parrly.db` with a verified backup, then restart and check `/ready`. Do not use the SQLite helper for PostgreSQL.

Group credentials remain bearer secrets stored in browser `localStorage`; browser-profile or same-origin script access can expose them. Owner access keys can now be rotated from the invite dialog, which immediately invalidates the previous owner key. This does not protect against XSS or replace account authentication; keep dependencies updated and deploy only over HTTPS.
