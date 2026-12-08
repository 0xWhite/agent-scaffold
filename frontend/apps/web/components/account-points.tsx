"use client";

import { api, formatDateTimeFor, ledgerReasonFor, type LedgerEntry, type Points, type UserPackages } from "@zomeli/api";
import { useEffect, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Alert, Empty, Skeleton } from "./ui/feedback";
import { ScrollArea } from "./ui/scroll-area";

export function AccountPoints({ email, points }: { email: string; points: Points | null }) {
  const { locale, t } = useI18n();
  const [packages, setPackages] = useState<UserPackages | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void api<UserPackages>("/packages", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setPackages(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setError((cause as Error).message);
    });
    return () => controller.abort();
  }, [attempt]);

  const numLocale = locale === "en" ? "en-US" : "zh-CN";
  const current = packages?.current ?? null;
  const planPercent = current && current.points > 0
    ? Math.max(0, Math.min(100, Math.round((current.available / current.points) * 100)))
    : 0;

  return (
    <div className="grid gap-4">
      <section
        className="rounded-xl border border-line-soft bg-elevated/55 p-4"
        aria-labelledby="current-package-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 id="current-package-title" className="text-[12px] font-medium text-muted">
              {t("points.balanceLabel")}
            </h4>
            <div className="mt-1 text-[26px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {points ? points.balance.toLocaleString(numLocale) : "—"}
              <span className="ml-1.5 text-[13px] font-medium text-muted">
                {locale === "en" ? "pts" : "积分"}
              </span>
            </div>
            <p className="mt-1.5 mb-0 truncate text-[12px] text-muted" title={email}>{email}</p>
          </div>
          {current && (
            <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] font-medium text-ink">
              {current.plan_name}
            </span>
          )}
        </div>

        <div className="mt-3.5 border-t border-line-soft pt-3.5">
          {error ? (
            <Alert className="package-error">
              <span>{error}</span>
              <Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>
                {t("common.retry")}
              </Button>
            </Alert>
          ) : !packages ? (
            <div role="status" className="space-y-2">
              <span className="sr-only">{t("points.loadingPackage")}</span>
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-2 w-full" />
            </div>
          ) : (
            <div className="grid gap-2.5">
              {current ? (
                <>
                  <div className="flex items-center justify-between gap-2 text-[12.5px] tabular-nums">
                    <span className="font-medium text-text">
                      {t("points.packageAvailable", {
                        available: current.available.toLocaleString(numLocale),
                        total: current.points.toLocaleString(numLocale),
                      })}
                    </span>
                    <span className="text-[11.5px] text-muted">{planPercent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/70" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-ink/85 transition-all duration-300"
                      style={{ width: `${planPercent}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-muted">
                    <span>
                      {t("points.expiresAt")}
                      <time dateTime={current.expires_at}>{formatDateTimeFor(current.expires_at, locale)}</time>
                    </span>
                  </div>
                </>
              ) : (
                <p className="m-0 text-[13px] text-muted">{t("points.noActivePackage")}</p>
              )}
              <p className="m-0 text-[12px] leading-relaxed text-muted">
                {t("points.permanentPoints", { count: packages.permanent_points.toLocaleString(numLocale) })}
              </p>
            </div>
          )}
        </div>
      </section>

      {packages && packages.plans.length > 0 && (
        <section className="grid gap-2.5" aria-labelledby="available-plans-title">
          <h4 id="available-plans-title" className="text-[12.5px] font-semibold text-muted">
            {t("points.availablePlansHeading")}
          </h4>
          <ul className="m-0 grid list-none gap-2 p-0">
            {packages.plans.map(plan => (
              <li
                key={plan.id}
                className="rounded-xl border border-line-soft bg-canvas px-3.5 py-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[13.5px] font-semibold text-ink">{plan.name}</strong>
                  <span className="shrink-0 text-[12px] font-medium text-text tabular-nums">
                    {t("points.planSummary", {
                      points: plan.points.toLocaleString(numLocale),
                      days: plan.duration_days,
                    })}
                  </span>
                </div>
                {plan.description && (
                  <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-muted">{plan.description}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="m-0 text-[12px] text-muted">{t("points.contactAdminPlan")}</p>
        </section>
      )}
    </div>
  );
}

export function PointsLedger({ entries }: { entries?: LedgerEntry[] }) {
  const { locale, t } = useI18n();
  if (!entries) {
    return (
      <div role="status" className="space-y-2 py-1">
        <span className="sr-only">{t("points.loadingLedger")}</span>
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
    );
  }
  if (!entries.length) return <Empty className="points-empty">{t("points.ledgerEmpty")}</Empty>;

  return (
    <ScrollArea className="points-scroll" role="region" aria-label={t("points.ledgerScrollAria")} tabIndex={0}>
      <ul className="points-list" aria-label={t("points.ledgerListAria")}>
        {entries.map((entry, index) => (
          <li key={`${entry.created_at}-${index}`}>
            <span>
              {ledgerReasonFor(entry.reason, locale)}
              {entry.note && <small>{entry.note}</small>}
              <small>{formatDateTimeFor(entry.created_at, locale)}</small>
            </span>
            <strong className={entry.amount > 0 ? "font-mono text-success-ink" : "font-mono text-text"}>
              {entry.amount > 0 ? "+" : ""}{entry.amount}
            </strong>
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
