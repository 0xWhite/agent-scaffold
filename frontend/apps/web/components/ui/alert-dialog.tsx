"use client";

import * as Primitive from "@radix-ui/react-alert-dialog";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const AlertDialog = Primitive.Root;
export const AlertDialogTitle = Primitive.Title;
export const AlertDialogDescription = Primitive.Description;
export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogAction = Primitive.Action;

export function AlertDialogContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="zomeli-overlay fixed inset-0 z-20 bg-[var(--overlay)]" />
      <Primitive.Content
        className={cn("zomeli-dialog fixed top-1/2 left-1/2 z-[21] -translate-x-1/2 -translate-y-1/2", className)}
        {...props}
      />
    </Primitive.Portal>
  );
}
