"""Pluggable external search/research provider interface (domain-neutral)."""
from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class NoteSearchProvider(Protocol):
    """Pluggable content/web search provider interface for custom business domains."""

    provider_key: str

    async def search(self, query: str) -> dict: ...

    async def __call__(self, query: str) -> dict: ...


def verified_quotes(quotes, sources, limit):
    result = []
    seen = set()
    for item in quotes:
        quote = item.quote.strip()
        source = sources.get(item.source_id, {})
        key = (item.source_id, quote)
        if not quote or key in seen or not any(quote in source.get(field, "") for field in ("title", "excerpt")):
            continue
        seen.add(key)
        result.append({"source_id": item.source_id, "quote": quote})
        if len(result) == limit:
            break
    return result


def create_note_search_provider() -> NoteSearchProvider | None:
    """Return a custom NoteSearchProvider if configured for this project, or None by default."""
    return None
