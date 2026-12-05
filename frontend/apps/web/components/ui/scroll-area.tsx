"use client";

import * as Primitive from "@radix-ui/react-scroll-area";
import type { ComponentProps } from "react";

export function ScrollArea({ children, ...props }: ComponentProps<typeof Primitive.Viewport>) {
  return (
    <Primitive.Root className="relative min-h-0 overflow-hidden">
      <Primitive.Viewport {...props}>{children}</Primitive.Viewport>
      <Primitive.Scrollbar orientation="vertical" className="flex w-2 touch-none select-none p-0.5">
        <Primitive.Thumb className="flex-1 rounded bg-line-strong" />
      </Primitive.Scrollbar>
    </Primitive.Root>
  );
}
