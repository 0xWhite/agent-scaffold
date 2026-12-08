"use client";

import dynamic from "next/dynamic";

const SkillsPanel = dynamic(() => import("../skills-panel").then(m => m.SkillsPanel), { ssr: false });

export default function SkillsPage() {
  return <SkillsPanel />;
}
