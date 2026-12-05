FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_LINK_MODE=copy

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app
COPY pyproject.toml uv.lock alembic.ini ./
RUN uv sync --locked --no-dev

COPY migrations ./migrations
COPY zomeli ./zomeli

EXPOSE 9110
CMD ["uv", "run", "--no-sync", "uvicorn", "zomeli.main:app", "--host", "0.0.0.0", "--port", "9110"]
