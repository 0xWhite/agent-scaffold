"use client";

import dynamic from "next/dynamic";

const RagPanel = dynamic(() => import("../rag-panel").then(m => m.RagPanel), { ssr: false });

export default function RagPage() {
  return <RagPanel />;
}
