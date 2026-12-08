"use client";

import dynamic from "next/dynamic";

const MemoriesPanel = dynamic(() => import("../memories-panel").then(m => m.MemoriesPanel), { ssr: false });

export default function MemoriesPage() {
  return <MemoriesPanel />;
}
