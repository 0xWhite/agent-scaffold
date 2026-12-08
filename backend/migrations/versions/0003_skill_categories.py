"""Add skill_categories table with default bilingual skill categories."""
import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"

DEFAULT_CATEGORIES = [
    ("通用", "General", 0),
    ("文案", "Copywriting", 10),
    ("视觉", "Visuals", 20),
    ("调研", "Research", 30),
    ("运营", "Operations", 40),
]


def upgrade():
    table = op.create_table(
        "skill_categories",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(40), nullable=False, unique=True),
        sa.Column("name_en", sa.String(40), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    now_dt = datetime.now(UTC).replace(tzinfo=None)
    op.bulk_insert(
        table,
        [
            {
                "id": uuid.uuid4().hex,
                "name": name,
                "name_en": name_en,
                "sort_order": order,
                "created_at": now_dt,
            }
            for name, name_en, order in DEFAULT_CATEGORIES
        ],
    )


def downgrade():
    op.drop_table("skill_categories")
