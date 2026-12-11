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
- An IndexedDB-backed offline queue for transaction creates, edits, and deletes, with automatic replay after reconnect and idempotent client-generated transaction IDs.
- A newest-first activity feed with transaction edit/delete controls and a manual payment-recording form.
- Shareable invite links with a group preview and account-free guest joining.
- FastAPI endpoints for group, member, transaction, split, and balance operations.

Authentication and live exchange-rate lookup are still being built. Groups choose one restrained accent (terracotta, forest, cobalt, or slate); the rest of the interface uses neutral surfaces and follows the operating system light/dark preference. Non-base-currency expenses require a manually entered rate, saved with the transaction so later rate changes do not alter historical balances. Transaction mutations made offline are stored in browser IndexedDB and replayed in order when connectivity returns; transaction IDs are client-generated UUIDs so retries do not duplicate expenses. The dashboard keeps a local snapshot for offline viewing. Group links are bearer links: anyone with an invite can view the group and join it as an unclaimed member.

Group API access uses scoped bearer credentials rather than account login: a group credential is returned once at creation, and a guest who joins through an invite receives a credential for that group. Credentials are stored in the browser's local storage and only their SHA-256 hashes are persisted by the backend. Invite links provide a read-only preview and joining; joining grants group-wide editing access to that browser. Existing groups without a credential can be claimed once by someone holding the current invite; claiming rotates and invalidates that link. Owners can rotate the invite link later as well. These credentials are not individual accounts or role-based permissions, and anyone who joins is trusted with group-wide edit access.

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

Keep the terminal open while the server runs. Open `http://127.0.0.1:8001/health`; it should return `{"status":"ok"}`. Use the same address with `/docs` for the interactive API docs. Port `8001` avoids Windows denying access to port `8000`; if it is also unavailable, choose another port such as `8080` and use that port in the URL.

Do not run `python run.py`—there is no `run.py` in this project. Start the server with the `python -m uvicorn app.main:app ...` command above.

If PowerShell blocks virtual-environment activation, skip activation and run the commands using the venv's Python explicitly:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

The default SQLite database is `backend/parrly.db` (the working directory must be `backend` when running migrations or the server). For the PowerShell command above, the health check is at `http://localhost:8000/health`; interactive API documentation is at `http://localhost:8000/docs`.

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

The repository validates that payer allocations and shares each total the transaction amount and belong to the same group. Group balance reads convert allocations with the saved exchange-rate snapshot and return integer minor units in the group's base currency. For non-base expenses, the expense form accepts a manual rate expressed as one transaction-currency unit to group-base units; Parrly does not fetch rates. Members with transaction history cannot be deleted; there is no member-delete endpoint, so old allocations remain attached to their original member. The dashboard persists the current group ID and latest group snapshot in browser local storage. The group’s invite token is used in `/join/<token>` links; invitees can preview the group and join under a display name without an account. Invitees can read the group preview before joining; a successful join returns a group-scoped editing credential. Credentials are stored in browser local storage, so anyone with access to that browser profile can use the credential. Group-wide editing remains shared among members; individual read/edit roles and account login are not implemented.

## Tests and checks

Run the backend tests:

```powershell
cd backend
py -m pytest
```

Run the frontend core unit tests from the frontend directory:

```powershell
cd frontend
npx --yes tsx --test src/core/splits.test.ts src/core/settle.test.ts src/lib/parrly.test.ts
```

Run the frontend production build:

```powershell
cd frontend
npm run build
```

To apply future database revisions, run `py -m alembic upgrade head` from `backend/`.
