"use client";

import * as Primitive from "@radix-ui/react-tooltip";
import type { ReactElement } from "react";

// Returning focus after a dialog is not a new request for the trigger's hint.
const restoringFocus = new WeakSet<HTMLElement>();
export function restoreFocusWithoutTooltip(element: HTMLElement | null) {
  if (!element) return;
  restoringFocus.add(element);
  try { element.focus({ preventScroll: true }); }
  finally { restoringFocus.delete(element); }
}

export const TooltipProvider = Primitive.Provider;
export function Tooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Primitive.Root>
      <Primitive.Trigger asChild onFocus={event => {
        if (restoringFocus.has(event.currentTarget)) event.preventDefault();
      }}>
        {children}
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          className="zomeli-tooltip pointer-events-none z-40 max-w-[min(380px,90vw)] whitespace-pre-wrap rounded-md border border-line-strong bg-elevated px-2.5 py-1.5 text-xs leading-relaxed text-ink shadow-lg"
          sideOffset={6}
          collisionPadding={8}
        >
          {label}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
