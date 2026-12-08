"use client";

import dynamic from "next/dynamic";

const CategoriesPanel = dynamic(() => import("../categories-panel").then(m => m.CategoriesPanel), { ssr: false });

export default function CategoriesPage() {
  return <CategoriesPanel />;
}
