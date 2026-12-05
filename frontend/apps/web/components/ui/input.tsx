import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "w-full min-w-0 rounded-[7px] border border-line bg-rail px-2.5 py-2 text-[13px] text-text disabled:opacity-55",
        className,
      )}
      {...props}
    />
  );
}
