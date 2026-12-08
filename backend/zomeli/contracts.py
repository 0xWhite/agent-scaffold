from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

Id = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
QuotaNote = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
RequestId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{8,80}$")]


class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=256)


class AdminCreate(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=10, max_length=256)


class AdminStatus(BaseModel):
    active: bool


class UserUpdate(BaseModel, extra="forbid"):
    email: str | None = Field(default=None, max_length=254)
    password: str | None = Field(default=None, max_length=256)
    active: bool | None = Field(default=None, strict=True)


class Target(BaseModel):
    artifact_id: Id
    version: int = Field(ge=1)
    field: Literal["title", "body", "angle", "image"] | None = None
    excerpt: str | None = Field(None, min_length=1, max_length=6000)
    item_id: str | None = Field(None, min_length=1, max_length=100)


class Turn(BaseModel):
    request_id: RequestId
    text: str = Field(min_length=1, max_length=12000)
    attachment_ids: list[Id] = Field(default_factory=list, max_length=4)
    target: Target | None = None
    quote_execution_id: Id | None = None
    skill_ids: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]] = Field(
        default_factory=list, max_length=5
    )
    tool_policy: Literal["auto", "curated", "all"] | None = None

    @field_validator("text")
    @classmethod
    def clean_text(cls, value):
        if not value.strip():
            raise ValueError("Empty message")
        return value.strip()


class RenameConversation(BaseModel, extra="forbid"):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class PinConversation(BaseModel, extra="forbid"):
    pinned: bool = Field(strict=True)


class Retry(BaseModel):
    request_id: RequestId


class Edit(BaseModel):
    version: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(max_length=32000)


class Restore(BaseModel):
    version: int = Field(ge=1)
    restore_version: int = Field(ge=1)


class MaterialNote(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32000)]


class MaterialSave(BaseModel):
    version: int | None = Field(None, ge=1)


class PackagePlanInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    name_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    description_en: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    points: int = Field(strict=True, ge=1, le=10_000_000)
    duration_days: int = Field(strict=True, ge=1, le=3650)
    active: bool = True


class PackageActivation(BaseModel):
    operation_id: Id
    plan_id: Id
    note: QuotaNote


class QuotaAdjustment(BaseModel):
    operation_id: Id
    amount: int = Field(strict=True, ge=-10_000_000, le=10_000_000)
    note: QuotaNote

    @field_validator("amount")
    @classmethod
    def nonzero(cls, value):
        if value == 0:
            raise ValueError("积分变动不能为 0")
        return value
