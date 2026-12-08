import type { ReactNode } from "react";
import { ChatApp } from "@/components/chat";

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ChatApp />
      {children}
    </>
  );
}
