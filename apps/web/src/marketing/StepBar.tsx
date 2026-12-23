import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { useMobileBottomNavHidden } from "../shell/mobileBottomNavHidden";
import { ErrorBanner, dividerClass } from "./marketingUi";

/**
 * The bar with a step's buttons, always in view. On a phone it stands on the
 * app's bottom menu, and drops with it when the menu hides.
 */
export function StepBar({
  error,
  children,
}: {
  /** In the bar, which covers the end of the page. */
  error?: string;
  children: ReactNode;
}) {
  const menuHidden = useMobileBottomNavHidden();
  return (
    <footer
      className={cn(
        "sticky bottom-[calc(0.625rem-var(--application-page-block-end,0px))] z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-(--card-surface,var(--surface)) px-3 py-3 shadow-(--card-shadow) sm:px-5",
        "max-[640px]:transition-[bottom] max-[640px]:duration-220 motion-reduce:transition-none",
        menuHidden
          ? "max-[640px]:bottom-[calc(0.5rem+var(--app-inset-bottom))]"
          : "max-[640px]:bottom-[calc(58px+0.5rem+var(--app-inset-bottom))]",
        dividerClass,
      )}
    >
      {error ? (
        <div className="basis-full">
          <ErrorBanner>{error}</ErrorBanner>
        </div>
      ) : null}
      {children}
    </footer>
  );
}
