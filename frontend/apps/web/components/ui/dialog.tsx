"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;
export const DialogDescription = DialogPrimitive.Description;
export function DialogTitle(props: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" tabIndex={-1} {...props} />;
}

// Focus a meaningful starting point without activating the first button's tooltip.
function focusDialog(event: Event) {
  const content = event.currentTarget;
  if (!(content instanceof HTMLElement)) return;
  const initial = content.querySelector<HTMLElement>("[data-dialog-initial-focus]:not(:disabled)")
    ?? content.querySelector<HTMLElement>('[data-slot="dialog-title"]') ?? content;
  event.preventDefault();
  initial.focus({ preventScroll: true });
}

export function DialogContent({ className, onOpenAutoFocus = focusDialog, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="zomeli-overlay fixed inset-0 z-20 bg-[var(--overlay)]" />
      <DialogPrimitive.Content
        className={cn("zomeli-dialog fixed top-1/2 left-1/2 z-[21] -translate-x-1/2 -translate-y-1/2", className)}
        onOpenAutoFocus={onOpenAutoFocus}
        {...props}
      />
    </DialogPrimitive.Portal>
  );
}
