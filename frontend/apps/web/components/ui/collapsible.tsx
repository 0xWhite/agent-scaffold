"use client";
import * as Primitive from "@radix-ui/react-collapsible";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
export const Collapsible = Primitive.Root;
export function CollapsibleTrigger({ children, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger data-slot="collapsible-trigger" {...props}>{children}<ChevronDown size={15} aria-hidden="true" /></Primitive.Trigger>;
}
export const CollapsibleContent = Primitive.Content;
