"use client";

import dynamic from "next/dynamic";

const PricingPanel = dynamic(() => import("./panel").then(m => m.PricingPanel), { ssr: false });

export default function PricingPage() {
  return <PricingPanel />;
}
