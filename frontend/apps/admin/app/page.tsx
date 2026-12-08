"use client";

import dynamic from "next/dynamic";
import { useAdmin } from "./admin-shell";

const DashboardPanel = dynamic(() => import("./dashboard").then(m => m.DashboardPanel), { ssr: false });

export default function DashboardPage() {
  const { navigateTo, openExecution } = useAdmin();
  return <DashboardPanel onNavigate={next => navigateTo(next)} onOpenExecution={openExecution} />;
}
