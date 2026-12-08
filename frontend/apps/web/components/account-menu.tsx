"use client";

import { api, type Account, type Points, type UserPackages } from "@zomeli/api";
import type { Locale } from "@zomeli/i18n";
import { ChevronRight, Coins, Globe, Info, LogOut, Moon, ReceiptText, Sun } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "./locale";
import { useTheme } from "./theme";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Skeleton } from "./ui/feedback";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

function formatShortDate(value: string, locale: Locale): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function AccountMenu({
  account,
  points,
  onRefreshPoints,
  onOpenPlans,
  onOpenLedger,
  onOpenAbout,
  onLogout,
}: {
  account: Account;
  points: Points | null;
  onRefreshPoints: () => void;
  onOpenPlans: (opener: HTMLElement) => void;
  onOpenLedger: (opener: HTMLElement) => void;
  onOpenAbout: (opener: HTMLElement) => void;
  onLogout: () => void;
}) {
  const { locale, setLocale, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [packages, setPackages] = useState<UserPackages | null>(null);
  const [pkgLoading, setPkgLoading] = useState(false);
  const [pkgError, setPkgError] = useState("");
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const balance = points?.balance ?? account.balance;
  const formattedBalance = balance.toLocaleString(locale === "en" ? "en-US" : "zh-CN");
  const initial = account.email[0]?.toUpperCase() || "U";

  const loadPackages = useCallback((signal?: AbortSignal) => {
    setPkgLoading(true);
    setPkgError("");
    void api<UserPackages>("/packages", { signal })
      .then(result => {
        if (!signal?.aborted) setPackages(result);
      })
      .catch(cause => {
        if (!signal?.aborted) setPkgError((cause as Error).message);
      })
      .finally(() => {
        if (!signal?.aborted) setPkgLoading(false);
      });
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    loadPackages(controller.signal);
    onRefreshPoints();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onViewportChange = () => updatePosition();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      controller.abort();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, loadPackages, onRefreshPoints, updatePosition]);

  const currentPlan = packages?.current ?? null;
  const planPercent = currentPlan && currentPlan.points > 0
    ? Math.max(0, Math.min(100, Math.round((currentPlan.available / currentPlan.points) * 100)))
    : 0;

  function triggerAction(action: (opener: HTMLElement) => void) {
    const opener = triggerRef.current;
    setOpen(false);
    if (opener) action(opener);
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`account-pill${open ? " is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("chat.accountAndPoints")}
        title={account.email}
        onClick={() => setOpen(cur => !cur)}
      >
        <span className="account-pill-credits">
          <Coins size={14} className="account-pill-coin" aria-hidden="true" />
          <span className="account-pill-count">{formattedBalance}</span>
          <span className="account-pill-unit">{locale === "en" ? "pts" : "积分"}</span>
        </span>
        <span className="account-pill-divider" aria-hidden="true" />
        <Avatar className="account-pill-avatar" aria-hidden="true">
          <AvatarFallback>{initial}</AvatarFallback>
        </Avatar>
      </button>

      {open && pos && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t("chat.accountAndPoints")}
          style={{ top: pos.top, right: pos.right }}
          className="account-popover fixed z-40 w-[316px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-84px)] overflow-y-auto rounded-2xl border border-line bg-surface p-3.5 text-text shadow-[0_18px_48px_var(--shadow)]"
        >
          {/* User Identity Row */}
          <div className="flex items-center gap-3 px-1 pb-3">
            <Avatar className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-line bg-elevated text-sm font-semibold text-ink">
              <AvatarFallback>{initial}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-ink" title={account.email}>
                {account.email}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                {pkgLoading && !packages ? (
                  <Skeleton className="h-4 w-24" />
                ) : currentPlan ? (
                  <>
                    <span className="inline-flex items-center rounded-full border border-line-soft bg-elevated px-2 py-0.5 text-[11px] font-medium text-text">
                      {currentPlan.plan_name}
                    </span>
                    <span className="truncate">
                      {t("points.expiresShort", { date: formatShortDate(currentPlan.expires_at, locale) })}
                    </span>
                  </>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-line-soft bg-elevated px-2 py-0.5 text-[11px] font-medium text-muted">
                    {t("points.noPlanBadge")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Highlighted Credits & Plan Card */}
          <div className="rounded-xl border border-line-soft bg-elevated/55 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] text-muted">{t("points.balanceLabel")}</div>
                <div className="mt-1 text-[26px] font-bold leading-none tracking-tight text-ink tabular-nums">
                  {formattedBalance}
                </div>
              </div>
              <button
                type="button"
                onClick={() => triggerAction(onOpenPlans)}
                className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-[12px] font-medium text-on-primary transition-colors hover:bg-primary-hover"
              >
                {t("points.planDetails")}
              </button>
            </div>

            {pkgError ? (
              <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-muted">
                <span className="truncate">{pkgError}</span>
                <button
                  type="button"
                  onClick={() => loadPackages()}
                  className="shrink-0 text-ink underline underline-offset-2"
                >
                  {t("common.retry")}
                </button>
              </div>
            ) : currentPlan ? (
              <div className="mt-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
                  <span className="text-text">
                    {t("points.planRatio", {
                      available: currentPlan.available.toLocaleString(locale === "en" ? "en-US" : "zh-CN"),
                      total: currentPlan.points.toLocaleString(locale === "en" ? "en-US" : "zh-CN"),
                    })}
                  </span>
                  <span className="text-[11px] text-muted">{planPercent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/70" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-300 ease-[var(--ease-out)]"
                    style={{ width: `${planPercent}%` }}
                  />
                </div>
                <p className="m-0 text-[11.5px] leading-snug text-muted">
                  {t("points.permanentShort", {
                    count: (packages?.permanent_points ?? 0).toLocaleString(locale === "en" ? "en-US" : "zh-CN"),
                  })}
                </p>
              </div>
            ) : packages ? (
              <p className="mt-3 mb-0 text-[12px] text-muted">
                {t("points.permanentOnly", {
                  count: packages.permanent_points.toLocaleString(locale === "en" ? "en-US" : "zh-CN"),
                })}
              </p>
            ) : null}
          </div>

          {/* Borderless Action & Preference Rows */}
          <div className="mt-2.5 grid gap-0.5">
            <button
              type="button"
              onClick={() => triggerAction(onOpenLedger)}
              className="flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-[13.5px] text-text transition-colors hover:bg-elevated/75 hover:text-ink"
            >
              <span className="flex items-center gap-2.5">
                <ReceiptText size={16} className="shrink-0 text-muted" aria-hidden="true" />
                <span>{t("sheet.ledgerTitle")}</span>
              </span>
              <ChevronRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
            </button>

            <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg px-2.5 text-[13.5px] text-text">
              <span className="flex items-center gap-2.5">
                {theme === "light" ? (
                  <Sun size={16} className="shrink-0 text-muted" aria-hidden="true" />
                ) : (
                  <Moon size={16} className="shrink-0 text-muted" aria-hidden="true" />
                )}
                <span>{t("theme.appearance")}</span>
              </span>
              <ToggleGroup
                type="single"
                aria-label={t("theme.appearance")}
                value={theme}
                onValueChange={value => {
                  if (value === "dark" || value === "light") setTheme(value);
                }}
                className="inline-flex items-center gap-0.5 rounded-lg border border-line-soft bg-canvas p-0.5"
              >
                <ToggleGroupItem
                  value="dark"
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors ${
                    theme === "dark" ? "bg-elevated text-ink shadow-xs" : "text-muted hover:text-text"
                  }`}
                >
                  <Moon size={12} aria-hidden="true" />
                  {t("theme.dark")}
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="light"
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors ${
                    theme === "light" ? "bg-elevated text-ink shadow-xs" : "text-muted hover:text-text"
                  }`}
                >
                  <Sun size={12} aria-hidden="true" />
                  {t("theme.light")}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg px-2.5 text-[13.5px] text-text">
              <span className="flex items-center gap-2.5">
                <Globe size={16} className="shrink-0 text-muted" aria-hidden="true" />
                <span>{t("sheet.language")}</span>
              </span>
              <ToggleGroup
                type="single"
                aria-label={t("sheet.language")}
                value={locale}
                onValueChange={value => {
                  if (value === "zh" || value === "en") {
                    setOpen(false);
                    setLocale(value);
                  }
                }}
                className="inline-flex items-center gap-0.5 rounded-lg border border-line-soft bg-canvas p-0.5"
              >
                <ToggleGroupItem
                  value="zh"
                  className={`inline-flex h-7 items-center rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                    locale === "zh" ? "bg-elevated text-ink shadow-xs" : "text-muted hover:text-text"
                  }`}
                >
                  中文
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="en"
                  className={`inline-flex h-7 items-center rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                    locale === "en" ? "bg-elevated text-ink shadow-xs" : "text-muted hover:text-text"
                  }`}
                >
                  EN
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <button
              type="button"
              onClick={() => triggerAction(onOpenAbout)}
              className="flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-[13.5px] text-text transition-colors hover:bg-elevated/75 hover:text-ink"
            >
              <span className="flex items-center gap-2.5">
                <Info size={16} className="shrink-0 text-muted" aria-hidden="true" />
                <span>{t("sheet.aboutTitle")}</span>
              </span>
              <ChevronRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
          </div>

          <div className="my-2 border-t border-line-soft" />

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] text-text transition-colors hover:bg-[var(--error-bg)] hover:text-[var(--error-ink)]"
          >
            <LogOut size={16} className="shrink-0" aria-hidden="true" />
            <span>{t("sheet.logout")}</span>
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
