from pydantic import BaseModel, Field


class MemberCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class Member(BaseModel):
    id: str
    name: str


class ExpenseCreate(BaseModel):
    description: str = Field(min_length=1, max_length=120)
    amount: int = Field(gt=0)
    currency: str = "USD"
    payer_ids: list[str]
    split_mode: str = "equal"
    split_values: list[int | float | str | None] | None = None
    sharer_ids: list[str] | None = None
