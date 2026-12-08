"use client";

import dynamic from "next/dynamic";

const PackageCatalog = dynamic(() => import("../packages").then(m => m.PackageCatalog), { ssr: false });

export default function PackagePlansPage() {
  return <PackageCatalog />;
}
