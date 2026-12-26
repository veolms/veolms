import type { ReactNode } from "react";

import { AccentGlow } from "../components/AccentGlow";
import { surfaceClass } from "./workshopHelpers";

/**
 * A card that stands alone on a workshop page (not found, no access,
 * couldn't load): the profile card's accent glow, an icon, a title, a line
 * and the way on. One look for every such screen.
 */
export function WorkshopStateCard({
  icon,
  title,
  message,
  children,
  role,
}: {
  icon: ReactNode;
  title: string;
  message: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div
      role={role}
      className={`${surfaceClass} relative isolate grid min-h-80 place-items-center content-center px-6 py-12 text-center`}
    >
      <AccentGlow />
      <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/15 text-(--accent-ink,var(--accent)) ring-1 ring-(--accent)/25">
        {icon}
      </span>
      <h2 className="mt-4 text-lg font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-md text-sm text-(--muted)">{message}</p>
      {children ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {children}
        </div>
      ) : null}
    </div>
  );
}
