import { ScrollArea } from "./ui/scroll-area";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./ui/collapsible";
import { Alert, Empty, Skeleton } from "./ui/feedback";
import { api, ledgerReason, type LedgerEntry, type Points, type UserPackages } from "@zomeli/api";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";

export function AccountPoints({ email, points }: { email: string; points: Points | null }) {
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
    <h3>{points ? `${points.balance} 积分` : "— 积分"}</h3>
    <section className="package-summary" aria-labelledby="current-package-title">
      <h4 id="current-package-title">我的套餐</h4>
      {error ? <Alert className="package-error"><span>{error}</span><Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>重试</Button></Alert>
        : !packages ? <div role="status"><span className="sr-only">正在读取套餐…</span><Skeleton /></div>
        : <>
          {packages.current ? <>
            <strong>{packages.current.plan_name}</strong>
            <p>套餐可用 {packages.current.available} / {packages.current.points} 积分</p>
            <p>到期时间：<time dateTime={packages.current.expires_at}>{new Date(packages.current.expires_at).toLocaleString("zh-CN")}</time></p>
          </> : <p>当前没有生效的套餐。</p>}
          <p>长期可用 {packages.permanent_points} 积分。套餐积分优先使用，到期未用完的部分失效。</p>
        </>}
    </section>
    {packages && packages.plans.length > 0 && <Collapsible className="package-catalog">
      <CollapsibleTrigger>查看可开通的套餐</CollapsibleTrigger><CollapsibleContent>
      <ul>{packages.plans.map(plan => <li key={plan.id}>
        <strong>{plan.name}</strong>
        <p>{plan.points} 积分 · 有效期 {plan.duration_days} 天</p>
        {plan.description && <p>{plan.description}</p>}
      </li>)}</ul>
      <p>如需开通，请联系管理员。</p>
    </CollapsibleContent></Collapsible>}
  </>;
}

export function PointsLedger({ entries }: { entries?: LedgerEntry[] }) {
  if (!entries) return <div role="status"><span className="sr-only">正在读取积分明细…</span><Skeleton /></div>;
  if (!entries.length) return <Empty className="points-empty">暂无积分变动。</Empty>;

  return <ScrollArea className="points-scroll" role="region" aria-label="积分明细滚动区" tabIndex={0}><ul className="points-list" aria-label="积分变动记录">{entries.map((entry, index) => <li key={`${entry.created_at}-${index}`}>
    <span>{ledgerReason(entry.reason)}{entry.note && <small>{entry.note}</small>}<small>{new Date(entry.created_at).toLocaleString("zh-CN")}</small></span>
    <strong>{entry.amount > 0 ? "+" : ""}{entry.amount}</strong>
  </li>)}</ul></ScrollArea>;
}
