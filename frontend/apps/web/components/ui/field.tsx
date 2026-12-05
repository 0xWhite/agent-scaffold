"use client";

import * as Label from "@radix-ui/react-label";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Field({ children, className, ...props }: ComponentProps<"div">) {
  return <div data-slot="field" className={cn("grid gap-1.5", className)} {...props}>{children}</div>;
}

export const FieldLabel = Label.Root;
