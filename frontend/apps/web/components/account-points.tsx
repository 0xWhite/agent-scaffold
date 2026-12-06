"use client";

import { api, formatDateTimeFor, ledgerReasonFor, type LedgerEntry, type Points, type UserPackages } from "@zomeli/api";
import { useEffect, useState } from "react";
import { useI18n } from "./locale";
import { Button } from "./ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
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

  return <>
    <p>{email}</p>
    <h3>{points ? t("points.balance", { count: points.balance }) : t("points.balancePlaceholder")}</h3>
    <section className="package-summary" aria-labelledby="current-package-title">
      <h4 id="current-package-title">{t("points.myPackage")}</h4>
      {error ? <Alert className="package-error"><span>{error}</span><Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>{t("common.retry")}</Button></Alert>
        : !packages ? <div role="status"><span className="sr-only">{t("points.loadingPackage")}</span><Skeleton /></div>
        : <>
          {packages.current ? <>
            <strong>{packages.current.plan_name}</strong>
            <p>{t("points.packageAvailable", { available: packages.current.available, total: packages.current.points })}</p>
            <p>{t("points.expiresAt")}<time dateTime={packages.current.expires_at}>{formatDateTimeFor(packages.current.expires_at, locale)}</time></p>
          </> : <p>{t("points.noActivePackage")}</p>}
          <p>{t("points.permanentPoints", { count: packages.permanent_points })}</p>
        </>}
    </section>
    {packages && packages.plans.length > 0 && <Collapsible className="package-catalog">
      <CollapsibleTrigger>{t("points.viewAvailablePlans")}</CollapsibleTrigger><CollapsibleContent>
      <ul>{packages.plans.map(plan => <li key={plan.id}>
        <strong>{plan.name}</strong>
        <p>{t("points.planSummary", { points: plan.points, days: plan.duration_days })}</p>
        {plan.description && <p>{plan.description}</p>}
      </li>)}</ul>
      <p>{t("points.contactAdminPlan")}</p>
    </CollapsibleContent></Collapsible>}
  </>;
}

export function PointsLedger({ entries }: { entries?: LedgerEntry[] }) {
  const { locale, t } = useI18n();
  if (!entries) return <div role="status"><span className="sr-only">{t("points.loadingLedger")}</span><Skeleton /></div>;
  if (!entries.length) return <Empty className="points-empty">{t("points.ledgerEmpty")}</Empty>;

  return <ScrollArea className="points-scroll" role="region" aria-label={t("points.ledgerScrollAria")} tabIndex={0}><ul className="points-list" aria-label={t("points.ledgerListAria")}>{entries.map((entry, index) => <li key={`${entry.created_at}-${index}`}>
    <span>{ledgerReasonFor(entry.reason, locale)}{entry.note && <small>{entry.note}</small>}<small>{formatDateTimeFor(entry.created_at, locale)}</small></span>
    <strong>{entry.amount > 0 ? "+" : ""}{entry.amount}</strong>
  </li>)}</ul></ScrollArea>;
}
