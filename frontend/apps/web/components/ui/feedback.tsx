import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Alert({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(
        "rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[13px] leading-relaxed text-error-ink",
        className,
      )}
      {...props}
    />
  );
}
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
