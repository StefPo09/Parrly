# Parrly

Parrly is a group-expense tracking application for trips, roommates, couples, and friend groups. The project uses Next.js, TypeScript, and Tailwind CSS for the web app, with a Python FastAPI backend and SQLAlchemy persistence.

## Current implementation

- Deterministic expense split helpers for equal, exact, weighted/share, and percentage allocations. Amounts are represented in integer minor units.
- Zod split-input schemas reject negative amounts, empty sharer lists, invalid weights, and percentages that do not total 100 before allocation.
- Net balance calculation and greedy debt simplification in the frontend core.
- SQLAlchemy persistence models and an initial Alembic migration for groups, members, transactions, payers, and shares.
- Repository functions for group creation, adding/renaming members, transaction create/edit/delete, and group balance reads.
- A group dashboard with total spend, member net balances, suggested settlements, and a working “Mark as paid” action.
- An expense form with single or multiple equal payers, selectable sharers, equal/exact/weighted splits, and a live remainder preview.
- A newest-first activity feed with transaction edit/delete controls and a manual payment-recording form.
- Shareable invite links with a group preview and account-free guest joining.
- FastAPI endpoints for group, member, transaction, split, and balance operations.

Authentication and live exchange-rate lookup are still being built. Group links are bearer links: anyone with an invite can view the group and join it as an unclaimed member.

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

From the repository root, install the backend dependencies, apply migrations, and start FastAPI:

```powershell
cd backend
py -m pip install -r requirements.txt
py -m alembic upgrade head
py -m uvicorn app.main:app --reload --port 8000
```

The default database is SQLite at `backend/parrly.db`. Set `DATABASE_URL` to use another SQLAlchemy-supported database. The health check is at `http://localhost:8000/health`; interactive API documentation is at `http://localhost:8000/docs`. The frontend calls `http://localhost:8000` by default; set `NEXT_PUBLIC_API_URL` to override it.

### Frontend

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`.

## Data model

The initial migration creates:

- **Groups**, with a base currency and share token.
- **Members**, which may be linked to a claimed user or remain unclaimed when added manually, by invite, or through a group link.
- **Transactions**, with type (`expense`, `transfer`, or `income`), amount in minor units, currency, date, and an exchange-rate snapshot relative to the group base currency.
- **Transaction payers** and **transaction shares**, which support multiple payers and participants.

The repository validates that payer allocations and shares each total the transaction amount and belong to the same group. Group balance reads convert allocations with the saved exchange-rate snapshot and return integer minor units in the group's base currency. Exchange rates must currently be supplied when writing a transaction; Parrly does not fetch rates. The dashboard persists the current group ID in browser local storage. The group’s invite token is used in `/join/<token>` links; invitees can preview the group, join under a display name, and start using it without an account.

## Tests and checks

Run the backend tests:

```powershell
cd backend
py -m pytest
```

Run the frontend core unit tests from the frontend directory:

```powershell
cd frontend
npx --yes tsx --test src/core/splits.test.ts src/core/settle.test.ts
```

Run the frontend production build:

```powershell
cd frontend
npm run build
```

To apply future database revisions, run `py -m alembic upgrade head` from `backend/`.
