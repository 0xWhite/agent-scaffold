import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "w-full min-w-0 rounded-[7px] border border-line bg-rail px-2.5 py-2 text-[13px] text-text disabled:opacity-55",
        className,
      )}
      {...props}
    />
  );
}
