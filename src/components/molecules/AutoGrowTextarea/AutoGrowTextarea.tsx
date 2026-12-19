import { useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";

import { Textarea } from "../../atoms/Textarea";
import { cn } from "../../../lib/utils";

/** A text field one line high that grows as soon as the text needs more. */
export function AutoGrowTextarea({ className, value, ...props }: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Measured at a height of nothing, so it also shrinks again when text is deleted.
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "0px";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);

  return (
    <Textarea
      ref={ref}
      rows={1}
      value={value}
      className={cn("min-h-10 resize-none overflow-hidden py-2.5 leading-5", className)}
      {...props}
    />
  );
}
