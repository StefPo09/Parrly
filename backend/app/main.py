from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .domain.balances import calculate_balances, simplify_debt
from .domain.splits import split_expense
from .routes.groups import router as groups_router

app = FastAPI(title="Parrly API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_methods=["*"],
    allow_headers=["*"],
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
