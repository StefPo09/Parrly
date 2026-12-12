import os
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from .database import get_db
from .domain.balances import calculate_balances, simplify_debt
from .domain.splits import split_expense
from .routes.groups import router as groups_router

app = FastAPI(title="Parrly API", version="0.1.0")
environment = os.getenv("PARRLY_ENVIRONMENT", "development").strip().lower()
configured_origins = [
    origin.strip()
    for origin in os.getenv("PARRLY_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
if environment == "production" and not configured_origins:
    raise RuntimeError("PARRLY_ALLOWED_ORIGINS must be configured in production")
if environment == "production":
    for origin in configured_origins:
        try:
            parsed_origin = urlsplit(origin)
            parsed_origin.port
        except ValueError as error:
            raise RuntimeError(
                "PARRLY_ALLOWED_ORIGINS must contain valid HTTPS origins"
            ) from error
        if (
            parsed_origin.scheme != "https"
            or not parsed_origin.hostname
            or "*" in parsed_origin.hostname
            or parsed_origin.path
            or parsed_origin.query
            or parsed_origin.fragment
            or parsed_origin.username
            or parsed_origin.password
        ):
            raise RuntimeError(
                "PARRLY_ALLOWED_ORIGINS must contain explicit HTTPS origins without paths"
            )

app.add_middleware(
    CORSMiddleware,
    allow_origins=configured_origins or ["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_origin_regex=(
        r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
        if environment != "production"
        else None
    ),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Client-Mutation-Id"],
)
app.include_router(groups_router)


class SplitRequest(BaseModel):
    total: int
    mode: str = "equal"
    values: list[int | float | str | None] | None = None


class BalanceRequest(BaseModel):
    member_ids: list[str]
    payments: list[tuple[str, int]] = []
    shares: list[tuple[str, int]] = []
    transfers: list[tuple[str, str, int]] = []


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def readiness(session: Session = Depends(get_db)):
    session.execute(text("SELECT 1 FROM groups LIMIT 0"))
    return {"status": "ready"}


@app.post("/api/split")
def split(request: SplitRequest):
    try:
        return {"amounts": split_expense(request.total, request.mode, request.values)}
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))


@app.post("/api/balances")
def balances(request: BalanceRequest):
    result = calculate_balances(
        request.member_ids,
        request.payments,
        request.shares,
        request.transfers,
    )
    return {
        "balances": result,
        "settlements": simplify_debt(result),
    }
