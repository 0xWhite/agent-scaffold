import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Alert(props: ComponentProps<"div">) { return <div data-slot="alert" role="alert" {...props} />; }
export function Badge(props: ComponentProps<"span">) { return <span data-slot="badge" {...props} />; }
export function Empty(props: ComponentProps<"div">) { return <div data-slot="empty" {...props} />; }
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      className={cn("h-9 rounded-lg bg-elevated motion-safe:animate-pulse", className)}
      {...props}
    />
  );
}
