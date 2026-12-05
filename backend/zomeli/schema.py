from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory


def migration_config():
    return Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))


def require_current_schema(engine):
    expected = set(ScriptDirectory.from_config(migration_config()).get_heads())
    with engine.connect() as connection:
        current = set(MigrationContext.configure(connection).get_current_heads())
    if current != expected:
        raise RuntimeError("请先在后端仓库执行 uv run alembic upgrade head。已有开发数据库请参考 README 的迁移步骤。")
