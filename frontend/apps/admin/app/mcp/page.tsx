"use client";

import dynamic from "next/dynamic";

const McpPanel = dynamic(() => import("../mcp-panel").then(m => m.McpPanel), { ssr: false });

export default function McpPage() {
  return <McpPanel />;
}
