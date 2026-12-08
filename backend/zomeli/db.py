import os
from datetime import UTC, datetime
from pathlib import Path
from typing import ClassVar
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    event,
    false,
)
from sqlalchemy.dialects.mysql import LONGBLOB, LONGTEXT
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def now():
    return datetime.now(UTC).replace(tzinfo=None)


def uid():
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    email: Mapped[str] = mapped_column(String(254), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(200))
    balance: Mapped[int] = mapped_column(Integer, default=0)
    reserved: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class AdminAccount(Base):
    __tablename__ = "admin_accounts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    email: Mapped[str] = mapped_column(String(254), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class Login(Base):
    __tablename__ = "logins"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    scope: Mapped[str] = mapped_column(String(16))
    expires: Mapped[datetime] = mapped_column(DateTime, index=True)


class AdminLogin(Base):
    __tablename__ = "admin_logins"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    admin_id: Mapped[str] = mapped_column(ForeignKey("admin_accounts.id"), index=True)
    expires: Mapped[datetime] = mapped_column(DateTime, index=True)


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (
        Index("ix_conversations_user_listing", "user_id", "deleted_at", "pinned", "updated_at", "id"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(120))
    pinned: Mapped[bool] = mapped_column(Boolean, server_default=false())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)
    active_execution: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class Execution(Base):
    __tablename__ = "executions"
    __table_args__ = (
        UniqueConstraint("user_id", "request_id"),
        Index("ix_executions_status_updated", "status", "updated_at"),
        Index("ix_executions_queue_poll", "status", "video_poll_at", "created_at", "id"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    payload: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    price: Mapped[int] = mapped_column(Integer)
    parent_id: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(String(300))
    video_started_at: Mapped[datetime | None] = mapped_column(DateTime)
    video_task_id: Mapped[str | None] = mapped_column(String(120))
    video_poll_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id"), index=True)
    execution_id: Mapped[str] = mapped_column(ForeignKey("executions.id"), index=True)
    role: Mapped[str] = mapped_column(String(16))
    content: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ExecutionEvent(Base):
    __tablename__ = "execution_events"
    __table_args__ = (
        Index("ix_execution_events_exec_kind_id", "execution_id", "kind", "id"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    execution_id: Mapped[str] = mapped_column(ForeignKey("executions.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24))
    data: Mapped[dict] = mapped_column(JSON)


class Artifact(Base):
    __tablename__ = "artifacts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24))
    current_version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class Revision(Base):
    __tablename__ = "artifact_revisions"
    artifact_id: Mapped[str] = mapped_column(ForeignKey("artifacts.id"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)
    origin: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class Asset(Base):
    __tablename__ = "assets"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    mime: Mapped[str] = mapped_column(String(100))
    text: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"), default="")
    data: Mapped[bytes | None] = mapped_column(LargeBinary().with_variant(LONGBLOB(), "mysql"))
    data_key: Mapped[str | None] = mapped_column(String(120))
    use: Mapped[str] = mapped_column(String(16), default="attachment")
    generated_at: Mapped[datetime | None] = mapped_column(DateTime)
    source_artifact_id: Mapped[str | None] = mapped_column(String(32))
    source_version: Mapped[int | None] = mapped_column(Integer)
    poster: Mapped[bytes | None] = mapped_column(LargeBinary().with_variant(LONGBLOB(), "mysql"))
    poster_key: Mapped[str | None] = mapped_column(String(120))
    duration: Mapped[int | None] = mapped_column(Integer)
    library_material_id: Mapped[str | None] = mapped_column(String(32))
    __table_args__ = (
        Index("ix_assets_conversation_material", "conversation_id", "library_material_id", unique=True),
        Index("ix_assets_conversation_use_gen", "conversation_id", "use", "generated_at"),
    )


class LibraryMaterial(Base):
    __tablename__ = "library_materials"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(12))
    name: Mapped[str] = mapped_column(String(200))
    mime: Mapped[str] = mapped_column(String(100))
    body: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"), default="")
    data: Mapped[bytes | None] = mapped_column(LargeBinary().with_variant(LONGBLOB(), "mysql"))
    data_key: Mapped[str | None] = mapped_column(String(120))
    poster: Mapped[bytes | None] = mapped_column(LargeBinary().with_variant(LONGBLOB(), "mysql"))
    poster_key: Mapped[str | None] = mapped_column(String(120))
    duration: Mapped[int | None] = mapped_column(Integer)
    source_key: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    __table_args__ = (
        UniqueConstraint("user_id", "source_key", name="uq_library_material_source"),
        Index("ix_library_material_owner_kind_date", "user_id", "kind", "created_at", "id"),
    )


class Ledger(Base):
    __tablename__ = "ledger"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    execution_id: Mapped[str | None] = mapped_column(ForeignKey("executions.id"), unique=True)
    amount: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class PackagePlan(Base):
    __tablename__ = "package_plans"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str] = mapped_column(String(80), default="", server_default="")
    description: Mapped[str] = mapped_column(String(300))
    description_en: Mapped[str] = mapped_column(String(300), default="", server_default="")
    points: Mapped[int] = mapped_column(Integer)
    duration_days: Mapped[int] = mapped_column(Integer)
    active: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class PackageGrant(Base):
    __tablename__ = "package_grants"
    __table_args__ = (
        Index("ix_package_grants_user_expires", "user_id", "expires_at"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    plan_id: Mapped[str] = mapped_column(ForeignKey("package_plans.id"))
    plan_name: Mapped[str] = mapped_column(String(80))
    points: Mapped[int] = mapped_column(Integer)
    remaining: Mapped[int] = mapped_column(Integer)
    reserved: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)


class PackageReservation(Base):
    __tablename__ = "package_reservations"
    execution_id: Mapped[str] = mapped_column(ForeignKey("executions.id"), primary_key=True)
    grant_id: Mapped[str] = mapped_column(ForeignKey("package_grants.id"))
    amount: Mapped[int] = mapped_column(Integer)


class QuotaOperation(Base):
    __tablename__ = "quota_operations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledger.id"), unique=True)
    admin_id: Mapped[str] = mapped_column(ForeignKey("admin_accounts.id"))
    note: Mapped[str] = mapped_column(String(300))


def database(url=None):
    if url is None:
        url = os.getenv("ZOMELI_DATABASE_URL")
    if not url:
        root = Path(__file__).resolve().parents[1] / ".data"
        root.mkdir(exist_ok=True)
        url = f"sqlite:///{root / 'zomeli.sqlite3'}"
    kwargs = {"pool_pre_ping": True}
    if not url.startswith("sqlite"):
        kwargs["pool_size"] = int(os.getenv("ZOMELI_DB_POOL_SIZE", "10"))
        kwargs["max_overflow"] = int(os.getenv("ZOMELI_DB_MAX_OVERFLOW", "20"))
        kwargs["pool_recycle"] = int(os.getenv("ZOMELI_DB_POOL_RECYCLE", "1800"))
    engine = create_engine(url, **kwargs)
    if engine.dialect.name == "sqlite":
        wal_initialized = False

        @event.listens_for(engine, "connect")
        def sqlite_settings(connection, _):
            nonlocal wal_initialized
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA busy_timeout=5000")
            if not wal_initialized:
                connection.execute("PRAGMA journal_mode=WAL")
                wal_initialized = True

    return engine, sessionmaker(bind=engine, expire_on_commit=False)


class AiSetting(Base):
    __tablename__ = "ai_settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    draft: Mapped[str | None] = mapped_column(Text)
    active: Mapped[str | None] = mapped_column(Text)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    __mapper_args__: ClassVar = {"version_id_col": revision}


class ModelProbe(Base):
    __tablename__ = "model_probes"
    __table_args__ = (
        Index("ix_model_probes_provider_model_created", "provider_key", "model", "created_at"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    provider_key: Mapped[str] = mapped_column(String(24), default="text")
    model: Mapped[str] = mapped_column(String(200))
    elapsed_ms: Mapped[int] = mapped_column(Integer)
    ping_ms: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(String(120))
    admin_id: Mapped[str | None] = mapped_column(ForeignKey("admin_accounts.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ProviderCatalog(Base):
    __tablename__ = "provider_catalog"
    __table_args__ = (
        UniqueConstraint("provider_key", "model_id", name="uq_provider_catalog_model"),
        Index("ix_provider_catalog_provider_enabled", "provider_key", "enabled"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    provider_key: Mapped[str] = mapped_column(String(24), index=True)
    model_id: Mapped[str] = mapped_column(String(200))
    vendor_group: Mapped[str] = mapped_column(String(60), default="待归组")
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    synced_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ProviderConnection(Base):
    __tablename__ = "provider_connections"
    provider_key: Mapped[str] = mapped_column(String(24), primary_key=True)
    modality: Mapped[str] = mapped_column(String(16), default="text")
    name: Mapped[str | None] = mapped_column(String(80))
    base_url: Mapped[str] = mapped_column(String(300))
    encrypted_key: Mapped[str | None] = mapped_column(Text)
    key_hint: Mapped[str | None] = mapped_column(String(24))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class PricingEvent(Base):
    """Append-only snapshots. The explicit revision PK serializes competing editors."""
    __tablename__ = "pricing_events"
    revision: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    action: Mapped[str] = mapped_column(String(12), index=True)
    version: Mapped[int] = mapped_column(Integer)
    book: Mapped[dict] = mapped_column(JSON)
    admin_id: Mapped[str] = mapped_column(ForeignKey("admin_accounts.id"))
    actor: Mapped[str] = mapped_column(String(254))
    note: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ExecutionTrace(Base):
    """Per-call LLM / media / tool trace with token usage and estimated points."""
    __tablename__ = "execution_traces"
    __table_args__ = (
        Index("ix_execution_traces_exec_id", "execution_id", "id"),
        Index("ix_execution_traces_created", "created_at"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    execution_id: Mapped[str] = mapped_column(ForeignKey("executions.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer, default=1)
    step: Mapped[str] = mapped_column(String(48))
    modality: Mapped[str] = mapped_column(String(16))
    provider_key: Mapped[str] = mapped_column(String(48), default="")
    model: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(16), default="succeeded")
    elapsed_ms: Mapped[int] = mapped_column(Integer, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0)
    unit_count: Mapped[int] = mapped_column(Integer, default=0)
    estimated_points: Mapped[float | None] = mapped_column(Float)
    fallback_from: Mapped[str | None] = mapped_column(String(120))
    request_preview: Mapped[str | None] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"))
    response_preview: Mapped[str | None] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"))
    error: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class McpServer(Base):
    """Configured external MCP server (Streamable HTTP / JSON-RPC) managed by admins."""
    __tablename__ = "mcp_servers"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    key: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    url: Mapped[str] = mapped_column(String(300), nullable=False)
    transport: Mapped[str] = mapped_column(String(24), default="streamable_http")
    auth_header_encrypted: Mapped[str | None] = mapped_column(Text)
    auth_hint: Mapped[str | None] = mapped_column(String(40))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    cached_tools: Mapped[list] = mapped_column(JSON, default=list)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_error: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class RagCategory(Base):
    """Admin-managed bilingual category catalog for knowledge base documents."""
    __tablename__ = "rag_categories"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name_en: Mapped[str] = mapped_column(String(40), nullable=False, default="", server_default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class RagDocument(Base):
    """Knowledge base document supporting personal, global (public), and restricted (user-granted) scopes."""
    __tablename__ = "rag_documents"
    __table_args__ = (
        Index("ix_rag_documents_user_created", "user_id", "created_at"),
        Index("ix_rag_documents_scope_status", "scope", "status"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), index=True)
    scope: Mapped[str] = mapped_column(String(20), default="personal", index=True)
    created_by_admin_id: Mapped[str | None] = mapped_column(ForeignKey("admin_accounts.id"))
    category: Mapped[str] = mapped_column(String(40), default="通用", server_default="通用", index=True)
    category_en: Mapped[str] = mapped_column(String(40), default="General", server_default="General")
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    filename: Mapped[str] = mapped_column(String(200), default="")
    mime: Mapped[str] = mapped_column(String(80), default="text/plain")
    size: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="ready", index=True)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    embedding_model: Mapped[str | None] = mapped_column(String(120))
    error: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class RagDocumentGrant(Base):
    """Explicit user access grant for restricted admin-managed knowledge documents."""
    __tablename__ = "rag_document_grants"
    __table_args__ = (
        UniqueConstraint("document_id", "user_id"),
        Index("ix_rag_document_grants_user", "user_id"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("rag_documents.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class RagChunk(Base):
    """Indexed text chunk with optional dense embedding vector."""
    __tablename__ = "rag_chunks"
    __table_args__ = (
        Index("ix_rag_chunks_doc_idx", "document_id", "chunk_index"),
        Index("ix_rag_chunks_user", "user_id"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("rag_documents.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    chunk_index: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"))
    token_estimate: Mapped[int] = mapped_column(Integer, default=0)
    embedding: Mapped[list | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ExecutionApproval(Base):
    """Human-in-the-loop approval checkpoint for high-risk or external tool calls."""
    __tablename__ = "execution_approvals"
    __table_args__ = (
        Index("ix_execution_approvals_exec_status", "execution_id", "status"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    execution_id: Mapped[str] = mapped_column(ForeignKey("executions.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    tool_call_id: Mapped[str] = mapped_column(String(120), nullable=False)
    tool_name: Mapped[str] = mapped_column(String(80), nullable=False)
    tool_source: Mapped[str] = mapped_column(String(24), default="builtin")
    description: Mapped[str] = mapped_column(String(300), default="")
    arguments: Mapped[dict] = mapped_column(JSON, default=dict)
    approved_arguments: Mapped[dict | None] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    note: Mapped[str | None] = mapped_column(String(300))
    checkpoint: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime)


class SkillCategory(Base):
    """Admin-managed bilingual category catalog for agent skills."""
    __tablename__ = "skill_categories"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name_en: Mapped[str] = mapped_column(String(40), nullable=False, default="", server_default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class AgentSkill(Base):
    """Reusable instruction skill (admin-managed global or user-created personal)."""
    __tablename__ = "agent_skills"
    __table_args__ = (
        Index("ix_agent_skills_scope_enabled", "scope", "enabled"),
        Index("ix_agent_skills_user_created", "user_id", "created_at"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    key: Mapped[str | None] = mapped_column(String(64), unique=True)
    scope: Mapped[str] = mapped_column(String(20), default="personal", index=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_by_admin_id: Mapped[str | None] = mapped_column(ForeignKey("admin_accounts.id"))
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    name_en: Mapped[str] = mapped_column(String(80), default="", server_default="")
    description: Mapped[str] = mapped_column(String(300), default="")
    description_en: Mapped[str] = mapped_column(String(300), default="", server_default="")
    category: Mapped[str] = mapped_column(String(40), default="general")
    category_en: Mapped[str] = mapped_column(String(40), default="", server_default="")
    content: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class AgentSkillFile(Base):
    """Bundled reference/example/resource file belonging to a multi-file skill package."""
    __tablename__ = "agent_skill_files"
    __table_args__ = (
        UniqueConstraint("skill_id", "path"),
        Index("ix_agent_skill_files_skill", "skill_id"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    skill_id: Mapped[str] = mapped_column(ForeignKey("agent_skills.id", ondelete="CASCADE"))
    path: Mapped[str] = mapped_column(String(260), nullable=False)
    mime: Mapped[str] = mapped_column(String(80), default="text/markdown")
    size: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class AgentSkillGrant(Base):
    """Explicit user access grant for restricted admin-managed skills."""
    __tablename__ = "agent_skill_grants"
    __table_args__ = (
        UniqueConstraint("skill_id", "user_id"),
        Index("ix_agent_skill_grants_skill", "skill_id"),
        Index("ix_agent_skill_grants_user", "user_id"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    skill_id: Mapped[str] = mapped_column(ForeignKey("agent_skills.id", ondelete="CASCADE"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class MemoryCategory(Base):
    """Admin-managed bilingual category catalog for long-term user memories."""
    __tablename__ = "memory_categories"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    key: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name_en: Mapped[str] = mapped_column(String(40), nullable=False, default="", server_default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class UserMemory(Base):
    """Cross-session long-term memory for a user (brand, product, preference, audience, fact)."""
    __tablename__ = "user_memories"
    __table_args__ = (
        Index("ix_user_memories_user_enabled", "user_id", "enabled"),
        Index("ix_user_memories_user_updated", "user_id", "updated_at"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(32), default="preference", index=True)
    content: Mapped[str] = mapped_column(String(500), nullable=False)
    confidence: Mapped[float] = mapped_column(Float, default=1.0)
    source: Mapped[str] = mapped_column(String(24), default="manual")
    source_conversation_id: Mapped[str | None] = mapped_column(String(32))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class UserMemorySetting(Base):
    """Per-user preferences for the cross-session memory module."""
    __tablename__ = "user_memory_settings"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    auto_extract: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)
