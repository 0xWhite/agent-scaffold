"""Add memory_categories, rag_categories tables and category columns on rag_documents."""
import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"

DEFAULT_MEMORY_CATEGORIES = [
    ("preference", "偏好习惯", "Preferences", 0),
    ("profile", "背景身份", "Profile", 10),
    ("fact", "事实信息", "Facts", 20),
    ("goal", "长期目标", "Goals", 30),
    ("other", "其他", "Other", 100),
]

DEFAULT_RAG_CATEGORIES = [
    ("通用", "General", 0),
    ("品牌规范", "Brand Guide", 10),
    ("产品资料", "Product Docs", 20),
    ("案例参考", "Case Studies", 30),
    ("行业报告", "Industry Reports", 40),
]


def upgrade():
    now_dt = datetime.now(UTC).replace(tzinfo=None)

    mem_table = op.create_table(
        "memory_categories",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("key", sa.String(32), nullable=False, unique=True),
        sa.Column("name", sa.String(40), nullable=False, unique=True),
        sa.Column("name_en", sa.String(40), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.bulk_insert(
        mem_table,
        [
            {
                "id": uuid.uuid4().hex,
                "key": key,
                "name": name,
                "name_en": name_en,
                "sort_order": order,
                "created_at": now_dt,
            }
            for key, name, name_en, order in DEFAULT_MEMORY_CATEGORIES
        ],
    )

    rag_table = op.create_table(
        "rag_categories",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(40), nullable=False, unique=True),
        sa.Column("name_en", sa.String(40), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.bulk_insert(
        rag_table,
        [
            {
                "id": uuid.uuid4().hex,
                "name": name,
                "name_en": name_en,
                "sort_order": order,
                "created_at": now_dt,
            }
            for name, name_en, order in DEFAULT_RAG_CATEGORIES
        ],
    )

    with op.batch_alter_table("rag_documents") as batch:
        batch.add_column(sa.Column("category", sa.String(40), nullable=False, server_default="通用"))
        batch.add_column(sa.Column("category_en", sa.String(40), nullable=False, server_default="General"))
        batch.create_index("ix_rag_documents_category", ["category"])


def downgrade():
    with op.batch_alter_table("rag_documents") as batch:
        batch.drop_index("ix_rag_documents_category")
        batch.drop_column("category_en")
        batch.drop_column("category")
    op.drop_table("rag_categories")
    op.drop_table("memory_categories")
