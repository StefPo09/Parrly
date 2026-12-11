# Parrly

A group expense-tracking and debt-splitting web application built with **Next.js**, **TypeScript**, **Tailwind CSS**, and **Python (FastAPI)**.

Inspired by apps like **Settle Up**, **Parrly** helps trips, roommates, couples, and friend groups log shared expenses, split bills flexibly, track net balances, and settle up in the fewest possible transfers.

---

## Core Ideas & Features

* **Flexible Expense Splitting:** Support equal splits, exact amounts, relative shares/weights, and percentages, with deterministic rounding in minor units (cents) so totals always add up cleanly.
* **Multiple Payers & Custom Sharers:** Handle single-payer bills, split payments across multiple payers, and expenses that only apply to a subset of group members.
* **Net Balances & Debt Simplification:** Calculate each member's net position (`paid - fair share + transfers`) and reduce messy pairwise IOUs into the fewest settlement transfers (`min(abs(debtor), creditor)`).
* **Multi-Currency Support:** Track expenses in local currencies while preserving exchange rate snapshots at creation time so historical balances do not shift unexpectedly.
* **Fast Group Sharing:** Create a group, add members, and share a link so participants can view balances, add expenses, and record settlements quickly.

---

## Tech Stack

* **Frontend:** Next.js (App Router), TypeScript, Tailwind CSS
* **Backend:** Python, FastAPI, Pydantic, SQLAlchemy / pytest

---

## Project Structure

```text
.
    ├── backend/                  # FastAPI API, domain math, DB models, tests
    │   ├── app/
    │   │   ├── domain/           # Pure split & debt-simplification logic
    │   │   ├── models/           # SQLAlchemy entities & Pydantic schemas
    │   │   └── main.py
    │   ├── migrations/           # Alembic schema migrations
    │   └── tests/
    └── frontend/                 # Next.js + TypeScript + Tailwind CSS UI
        └── src/
            ├── app/
            ├── components/
            ├── core/
            └── lib/
    ```

    ## Running locally

    ### Backend

    ```powershell
    cd backend
    py -m pip install -r requirements.txt
    py -m alembic upgrade head
    py -m uvicorn app.main:app --reload --port 8000
    ```

    The default database is SQLite at `backend/parrly.db`. Set `DATABASE_URL` to use another SQLAlchemy-supported database. Apply new schema revisions with `py -m alembic upgrade head`.

    The API health check is available at `http://localhost:8000/health`.

    ### Frontend

    ```powershell
    cd frontend
    npm install
    npm run dev
    ```

    Open `http://localhost:3000`.

    ## Tests

    ```powershell
    cd backend
    py -m pytest
    ```

    ### Initial persistence schema

    The initial Alembic revision creates groups, members (including unclaimed link-joined members), transactions, transaction payers, and transaction shares. Transaction amounts and allocations use integer minor units. Each transaction stores its currency and an exchange-rate snapshot relative to the group base currency.

    Repository functions in `backend/app/repositories/groups.py` provide group creation, member add/rename, atomic transaction create/edit/delete, and group balance reads. Every transaction's payer and share allocations must each sum to its amount and reference members in the same group. Balances convert allocations using each transaction's saved exchange-rate snapshot and return integer minor units in the group's base currency.