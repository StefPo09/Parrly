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
├── .github/
│   └── copilot-instructions.md
├── backend/                  # FastAPI API, domain math, DB models, tests
│   ├── app/
│   │   ├── domain/           # Pure split & debt-simplification logic
│   │   ├── models/           # Database & Pydantic schemas
│   │   ├── routes/           # REST endpoints
│   │   └── main.py
│   └── tests/
└── frontend/                 # Next.js + TypeScript + Tailwind CSS UI
    └── src/
            ├── app/
            ├── components/
            └── lib/
    ```

    ## Running locally

    ### Backend

    ```powershell
    cd backend
    py -m pip install -r requirements.txt
    py -m uvicorn app.main:app --reload --port 8000
    ```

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