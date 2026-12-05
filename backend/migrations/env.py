from alembic import context

from zomeli.db import Base, database


def run(connection):
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    engine, _ = database()
    context.configure(url=engine.url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    connection = context.config.attributes.get("connection")
    if connection is not None:
        run(connection)
    else:
        engine, _ = database()
        try:
            with engine.connect() as connection:
                run(connection)
        finally:
            engine.dispose()
