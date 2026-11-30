import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A multi-line text control. The same skin as `Input`, sized for prose: it
 * grows with its content and can be given a minimum height by the caller.
 */
const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "w-full rounded-md border border-line bg-card px-2.5 py-2 text-[13px] leading-[1.6] text-ink placeholder:text-placeholder transition-colors hover:border-gray-300 focus-visible:border-tertiary focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Textarea };
