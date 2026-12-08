"use client";

import dynamic from "next/dynamic";

const AiManagement = dynamic(() => import("../../ai-management").then(m => m.AiManagement), { ssr: false });

export default function AiProvidersPage() {
  return <AiManagement view="ai-providers" />;
}
