"""Add English bilingual display fields to package_plans and agent_skills."""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    with op.batch_alter_table("package_plans") as batch:
        batch.add_column(sa.Column("name_en", sa.String(80), nullable=False, server_default=""))
        batch.add_column(sa.Column("description_en", sa.String(300), nullable=False, server_default=""))
    with op.batch_alter_table("agent_skills") as batch:
        batch.add_column(sa.Column("name_en", sa.String(80), nullable=False, server_default=""))
        batch.add_column(sa.Column("description_en", sa.String(300), nullable=False, server_default=""))
        batch.add_column(sa.Column("category_en", sa.String(40), nullable=False, server_default=""))


def downgrade():
    with op.batch_alter_table("agent_skills") as batch:
        batch.drop_column("category_en")
        batch.drop_column("description_en")
        batch.drop_column("name_en")
    with op.batch_alter_table("package_plans") as batch:
        batch.drop_column("description_en")
        batch.drop_column("name_en")
