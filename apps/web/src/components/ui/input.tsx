import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";

import { cn } from "@/lib/utils";

/**
 * With autoComplete="off", text and email fields render as type="search":
 * otherwise Chrome on Android and iOS Safari put their autofill bar (passwords,
 * cards, addresses) over the keyboard, whatever autocomplete says; search
 * fields are never autofilled.
 */
function Input({
  className,
  type = "text",
  autoComplete,
  inputMode,
  enterKeyHint,
  ...props
}: React.ComponentProps<"input">) {
  const noAutofill =
    autoComplete === "off" && (type === "text" || type === "email");

  return (
    <InputPrimitive
      type={noAutofill ? "search" : type}
      autoComplete={autoComplete}
      inputMode={
        inputMode ?? (noAutofill && type === "email" ? "email" : undefined)
      }
      enterKeyHint={enterKeyHint ?? (noAutofill ? "done" : undefined)}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-none border border-input bg-transparent px-2.5 py-1 text-xs transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/20 md:text-xs dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        noAutofill && "[&::-webkit-search-cancel-button]:appearance-none",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
