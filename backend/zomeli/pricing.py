"""Enterprise unified rate card for AI models and tools. Execution settlement remains fixed-price."""
from decimal import Decimal, localcontext
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .db import PricingEvent as Event

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Positive = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=6)]
Rate = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=6)]
Count = Annotated[int, Field(ge=0, le=2_147_483_647)]

Modality = Literal["text", "image", "video", "embedding", "tool"]
BillingUnit = Literal["per_1m_tokens", "per_unit", "per_second"]
Currency = Literal["CNY", "USD"]
PricingMode = Literal["markup", "fixed"]

MODALITY_LABELS: dict[str, str] = {
    "text": "文本模型",
    "image": "图片生成",
    "video": "视频生成",
    "embedding": "向量模型",
    "tool": "工具与检索",
}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RateSettings(Strict):
    usd_cny: Positive = Decimal("7.20")
    points_per_cny: Positive = Decimal("100")
    default_markup: Positive = Decimal("1.5")


class RateCard(Strict):
    modality: Modality
    target: Label
    spec: Label = "标准"
    unit: BillingUnit = "per_1m_tokens"
    currency: Currency = "CNY"
    pricing_mode: PricingMode = "markup"
    markup: Positive | None = None
    min_tokens: Count = 0
    max_tokens: Count | None = None
    input_cost: Rate = Decimal("0")
    output_cost: Rate = Decimal("0")
    unit_cost: Rate = Decimal("0")
    fixed_input_points: Rate | None = None
    fixed_output_points: Rate | None = None
    fixed_points: Rate | None = None

    @model_validator(mode="after")
    def validate_card(self):
        if self.unit == "per_1m_tokens":
            if self.max_tokens is not None and self.max_tokens < self.min_tokens:
                raise ValueError("Token 上限不能小于下限")
            if self.pricing_mode == "fixed" and self.fixed_input_points is None and self.fixed_output_points is None:
                raise ValueError("固定积分模式下请填写输入或输出积分单价")
        elif self.pricing_mode == "fixed" and (self.fixed_points is None or self.fixed_points <= 0):
            raise ValueError("固定积分模式下单价积分必须大于 0")
        return self


def _fmt(value: Decimal) -> str:
    norm = value.normalize()
    text = format(norm, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


class Book(Strict):
    settings: RateSettings = Field(default_factory=RateSettings)
    rates: list[RateCard] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def unique_rates(self):
        seen: set[tuple[str, str, str]] = set()
        for r in self.rates:
            key = (r.modality, r.target, r.spec)
            if key in seen:
                raise ValueError("同一能力下的相同模型/工具不能重复配置相同规格")
            seen.add(key)

        ends: dict[tuple[str, str], float] = {}
        token_rates = [r for r in self.rates if r.unit == "per_1m_tokens"]
        for r in sorted(token_rates, key=lambda item: (item.modality, item.target, item.min_tokens)):
            group = (r.modality, r.target)
            if r.min_tokens <= ends.get(group, -1):
                raise ValueError("同一模型的输入 Token 区间不能重叠")
            ends[group] = float(r.max_tokens) if r.max_tokens is not None else float("inf")
        return self

    def quotes(self) -> list[dict[str, str]]:
        s = self.settings
        result: list[dict[str, str]] = []
        with localcontext() as ctx:
            ctx.prec = 32
            for r in self.rates:
                fx = s.usd_cny if r.currency == "USD" else Decimal("1")
                markup = r.markup if r.markup is not None else s.default_markup
                in_cny = r.input_cost * fx
                out_cny = r.output_cost * fx
                unit_cny = r.unit_cost * fx
                if r.pricing_mode == "fixed":
                    in_pts = r.fixed_input_points if r.fixed_input_points is not None else Decimal("0")
                    out_pts = r.fixed_output_points if r.fixed_output_points is not None else Decimal("0")
                    unit_pts = r.fixed_points if r.fixed_points is not None else Decimal("0")
                else:
                    in_pts = in_cny * markup * s.points_per_cny
                    out_pts = out_cny * markup * s.points_per_cny
                    unit_pts = unit_cny * markup * s.points_per_cny
                result.append({
                    "effective_markup": _fmt(markup),
                    "input_cny": _fmt(in_cny),
                    "output_cny": _fmt(out_cny),
                    "unit_cny": _fmt(unit_cny),
                    "input_points": _fmt(in_pts),
                    "output_points": _fmt(out_pts),
                    "unit_points": _fmt(unit_pts),
                })
        return result

    def estimate_call(
        self,
        *,
        modality: str,
        target: str,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        unit_count: int = 0,
    ) -> float | None:
        if not target:
            return None
        normalized_modality = "tool" if modality == "research" else modality
        s = self.settings
        with localcontext() as ctx:
            ctx.prec = 32
            for r in self.rates:
                if r.modality != normalized_modality or r.target != target:
                    continue
                fx = s.usd_cny if r.currency == "USD" else Decimal("1")
                markup = r.markup if r.markup is not None else s.default_markup
                if r.unit == "per_1m_tokens":
                    if prompt_tokens < r.min_tokens:
                        continue
                    if r.max_tokens is not None and prompt_tokens > r.max_tokens:
                        continue
                    if r.pricing_mode == "fixed":
                        in_rate = r.fixed_input_points or Decimal("0")
                        out_rate = r.fixed_output_points or Decimal("0")
                        pts = (Decimal(prompt_tokens) * in_rate + Decimal(completion_tokens) * out_rate) / Decimal(1_000_000)
                    else:
                        factor = fx * markup * s.points_per_cny / Decimal(1_000_000)
                        pts = (Decimal(prompt_tokens) * r.input_cost + Decimal(completion_tokens) * r.output_cost) * factor
                    return round(float(pts), 4)
                else:
                    units = Decimal(max(1, unit_count))
                    if r.pricing_mode == "fixed":
                        pts = (r.fixed_points or Decimal("0")) * units
                    else:
                        pts = r.unit_cost * fx * markup * s.points_per_cny * units
                    return round(float(pts), 4)
        return None


def normalize_book_payload(raw: dict | None) -> dict:
    """Convert legacy {factors, text, image, video} records into the unified rate card format."""
    if not raw or not isinstance(raw, dict):
        return Book().model_dump(mode="json")
    if "settings" in raw and "rates" in raw:
        return raw

    factors = raw.get("factors") or {}
    text_k = factors.get("text_k") or "1.5"
    video_k = factors.get("video_k") or "1.5"
    settings = {
        "usd_cny": str(factors.get("usd_cny") or "7.20"),
        "points_per_cny": str(factors.get("points_cny") or "100"),
        "default_markup": str(text_k),
    }
    rates: list[dict] = []
    for row in raw.get("text") or []:
        rates.append({
            "modality": "text",
            "target": row["model"],
            "spec": row.get("tier") or "标准",
            "unit": "per_1m_tokens",
            "currency": "USD",
            "pricing_mode": "markup",
            "markup": str(text_k),
            "min_tokens": int(row.get("minimum") or 0),
            "max_tokens": row.get("maximum"),
            "input_cost": str(row.get("input_usd") or "0"),
            "output_cost": str(row.get("output_usd") or "0"),
        })
    for row in raw.get("image") or []:
        spec = f"{row.get('resolution', '1K')} · {row.get('quality', '默认')}"
        rates.append({
            "modality": "image",
            "target": row["model"],
            "spec": spec,
            "unit": "per_unit",
            "currency": "CNY",
            "pricing_mode": "fixed",
            "fixed_points": str(row.get("points") or 1),
        })
    for row in raw.get("video") or []:
        scene = "含参考视频" if row.get("scene") == "reference" else "不含参考视频"
        spec = f"{row.get('resolution', '720p')} · {scene}"
        rates.append({
            "modality": "video",
            "target": row["model"],
            "spec": spec,
            "unit": "per_1m_tokens",
            "currency": "CNY",
            "pricing_mode": "markup",
            "markup": str(video_k),
            "input_cost": "0",
            "output_cost": str(row.get("cny") or "0"),
        })
    return {"settings": settings, "rates": rates}


class Command(Strict):
    revision: Count


class Save(Command):
    book: Book


class Publish(Command):
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


def latest(db, published=False):
    stmt = select(Event)
    if published:
        stmt = stmt.where(Event.action == "publish")
    return db.scalar(stmt.order_by(Event.revision.desc()).limit(1))


def book_of(event) -> Book:
    if not event:
        return Book()
    return Book.model_validate(normalize_book_payload(event.book))


def meta(e):
    return {
        "revision": e.revision,
        "version": e.version,
        "action": e.action,
        "actor": e.actor,
        "created_at": e.created_at.isoformat() + "Z",
        "note": e.note,
    }


def state(e):
    book = book_of(e)
    return {
        "revision": e.revision if e else 0,
        "version": e.version if e else 0,
        "draft": bool(e and e.action == "save"),
        "book": book.model_dump(mode="json"),
        "quotes": book.quotes(),
    }


def changed(before: Book, after: Book):
    def entries(b: Book):
        items: dict[tuple[str, ...], object] = {
            ("全局参数", k): v for k, v in b.settings.model_dump(mode="json").items()
        }
        for r in b.rates:
            key = (MODALITY_LABELS.get(r.modality, r.modality), r.target, r.spec)
            items[key] = r.model_dump(mode="json")
        return items

    a, b = entries(before), entries(after)
    return [
        {"object": " · ".join(key), "before": a.get(key), "after": b.get(key)}
        for key in sorted(a.keys() | b.keys())
        if a.get(key) != b.get(key)
    ]


def pricing_router(scoped_db):
    router = APIRouter(prefix="/api/admin/pricing")
    from .common import authorize_admin as authorize

    def record(db, actor, action, cmd):
        head = latest(db)
        revision, version = (head.revision, head.version) if head else (0, 0)
        if cmd.revision != revision:
            raise HTTPException(409, "费率卡已变更，请刷新后重试")
        if action == "save":
            book = cmd.book
            if book == book_of(head):
                raise HTTPException(409, "没有费率变更")
        else:
            if not head or head.action != "save":
                raise HTTPException(409, "没有待发布的草稿")
            published = latest(db, published=True)
            book = book_of(head if action == "publish" else published)
            if action == "publish":
                if book == book_of(published):
                    raise HTTPException(409, "草稿与已发布版本相同，无需重复发布")
                version += 1
        pub = latest(db, published=True) if action != "publish" else None
        event = Event(
            revision=revision + 1,
            version=version,
            action=action,
            book=book.model_dump(mode="json"),
            admin_id=actor.id,
            actor=actor.email,
            note=cmd.note if action == "publish" else "",
        )
        db.add(event)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "费率卡已变更，请刷新后重试") from None
        pub = event if action == "publish" else pub
        return {**state(event), "published": meta(pub) if pub else None}

    @router.get("")
    def read(request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        head = latest(db)
        pub = (
            db.scalar(
                select(Event)
                .where(Event.revision <= head.revision, Event.action == "publish")
                .order_by(Event.revision.desc())
                .limit(1)
            )
            if head
            else None
        )
        return {**state(head), "published": meta(pub) if pub else None}

    @router.put("/draft")
    def save(cmd: Save, request: Request, response: Response, db=scoped_db):
        return record(db, authorize(db, request, response), "save", cmd)

    @router.post("/discard")
    def discard(cmd: Command, request: Request, response: Response, db=scoped_db):
        return record(db, authorize(db, request, response), "discard", cmd)

    @router.post("/publish")
    def publish(cmd: Publish, request: Request, response: Response, db=scoped_db):
        return record(db, authorize(db, request, response), "publish", cmd)

    @router.get("/events")
    def events(
        request: Request,
        response: Response,
        published: bool = False,
        offset: int = Query(0, ge=0),
        db=scoped_db,
    ):
        authorize(db, request, response)
        stmt = select(Event.revision, Event.version, Event.action, Event.actor, Event.created_at, Event.note)
        if published:
            stmt = stmt.where(Event.action == "publish")
        total = db.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = db.execute(stmt.order_by(Event.revision.desc()).offset(offset).limit(20))
        return {"items": [meta(e) for e in rows], "total": total}

    @router.get("/events/{revision}")
    def detail(revision: int, request: Request, response: Response, db=scoped_db):
        authorize(db, request, response)
        event = db.get(Event, revision)
        if not event:
            raise HTTPException(404, "费率记录不存在")
        prev = select(Event).where(Event.revision < revision)
        if event.action == "publish":
            prev = prev.where(Event.action == "publish")
        before = db.scalar(prev.order_by(Event.revision.desc()).limit(1))
        return {**state(event), "event": meta(event), "changes": changed(book_of(before), book_of(event))}

    return router
