#!/usr/bin/env python3
"""One-command initializer for new projects created from agent-scaffold."""
from __future__ import annotations

import argparse
import re
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _replace_site_config(app_name: str, description: str) -> None:
    cfg_path = ROOT / "frontend" / "packages" / "api" / "site.config.ts"
    text = cfg_path.read_text(encoding="utf-8")
    text = re.sub(r'appName:\s*"[^"]*"', f'appName: "{app_name}"', text, count=1)
    text = re.sub(r'appDescription:\s*"[^"]*"', f'appDescription: "{description}"', text, count=1)
    text = re.sub(r'adminTitle:\s*"[^"]*"', f'adminTitle: "{app_name} 管理后台"', text, count=1)
    cfg_path.write_text(text, encoding="utf-8")

    i18n_cfg = ROOT / "frontend" / "packages" / "i18n" / "config.ts"
    if i18n_cfg.exists():
        i18n_text = i18n_cfg.read_text(encoding="utf-8")
        i18n_text = re.sub(r'export const BRAND_NAME\s*=\s*"[^"]*";', f'export const BRAND_NAME = "{app_name}";', i18n_text, count=1)
        i18n_cfg.write_text(i18n_text, encoding="utf-8")


def _write_env_files(app_name: str, api_port: int, modules: str | None, default_locale: str) -> None:
    backend_example = (ROOT / "backend" / ".env.example").read_text(encoding="utf-8")
    backend_env = ROOT / "backend" / ".env"
    if not backend_env.exists():
        content = backend_example.replace("APP_NAME=Agent Studio", f"APP_NAME={app_name}")
        content = content.replace("ZOMELI_MASTER_KEY=", f"ZOMELI_MASTER_KEY={secrets.token_urlsafe(32)}")
        if modules:
            content = content.replace(
                "# ZOMELI_ENABLED_MODULES=rag,mcp,hitl,skills,memory,interactive",
                f"ZOMELI_ENABLED_MODULES={modules}",
            )
        backend_env.write_text(content, encoding="utf-8")
        print(f"Created {backend_env}")
    else:
        print(f"Skipped {backend_env} (already exists)")

    api_origin = f"ZOMELI_API_ORIGIN=http://127.0.0.1:{api_port}\n"
    for app_dir in ("web", "admin"):
        env_local = ROOT / "frontend" / "apps" / app_dir / ".env.local"
        if not env_local.exists():
            extra = f"NEXT_PUBLIC_DEFAULT_LOCALE={default_locale}\n" if app_dir == "web" else ""
            env_local.write_text(api_origin + extra, encoding="utf-8")
            print(f"Created {env_local}")
        else:
            print(f"Skipped {env_local} (already exists)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Initialize a new Agent project from agent-scaffold")
    parser.add_argument("--name", default="Agent Studio", help="Display brand name for web & admin UI")
    parser.add_argument("--description", default="通用全栈 AI Agent 工作台", help="Short app description")
    parser.add_argument("--api-port", type=int, default=9110, help="Local FastAPI backend port (default: 9110)")
    parser.add_argument(
        "--default-locale",
        choices=("zh", "en", "auto"),
        default="zh",
        help="Default web UI locale for root redirect: zh, en, or auto (default: zh)",
    )
    parser.add_argument(
        "--modules",
        default="",
        help="Optional comma-separated module whitelist (e.g. rag,mcp,hitl,skills,memory,interactive)",
    )
    args = parser.parse_args()

    _replace_site_config(args.name.strip(), args.description.strip())
    _write_env_files(args.name.strip(), args.api_port, args.modules.strip() or None, args.default_locale)
    print(
        "\nInitialization complete!\n"
        "Next steps:\n"
        "  1. cd backend && docker compose up -d\n"
        "  2. cd backend && uv sync && uv run --env-file .env alembic upgrade head\n"
        "  3. cd backend && uv run --env-file .env python -m zomeli.cli admin@example.com --role admin\n"
        f"  4. cd backend && uv run --env-file .env uvicorn zomeli.main:app --reload --port {args.api_port}\n"
        "  5. cd frontend && pnpm install && pnpm dev:web   # and pnpm dev:admin\n"
    )


if __name__ == "__main__":
    main()
