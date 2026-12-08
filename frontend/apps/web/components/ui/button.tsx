import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Tooltip } from "./tooltip";

const buttonBase =
  "button inline-flex min-h-9 items-center justify-center gap-[7px] rounded-lg border border-transparent px-3 py-[7px] text-[13px] font-medium leading-[1.3] no-underline transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] enabled:active:scale-[0.97]";

const variants = cva("", {
  variants: {
    variant: {
      primary: cn(buttonBase, "bg-primary text-on-primary enabled:hover:bg-primary-hover enabled:hover:text-on-primary"),
      ghost: cn(buttonBase, "text-text enabled:hover:bg-elevated enabled:hover:text-ink"),
      outline: cn(buttonBase, "border-line bg-surface text-text enabled:hover:border-line-strong enabled:hover:bg-elevated enabled:hover:text-ink"),
      destructive: cn(buttonBase, "bg-destructive text-on-destructive enabled:hover:bg-destructive-hover"),
      custom: "",
    },
  },
  defaultVariants: { variant: "ghost" },
});

export function Button({ asChild, variant, className, tooltip, ...props }: ComponentProps<"button"> & VariantProps<typeof variants> & { asChild?: boolean; tooltip?: string }) {
  const Component = asChild ? Slot : "button";
  const button = <Component data-slot="button" className={cn(variants({ variant }), className)} {...props} />;
  return tooltip ? <Tooltip label={tooltip}>{button}</Tooltip> : button;
}
