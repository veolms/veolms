import { useState } from "react";
import { appBaseStylesheet } from "../../appStylesheet";
import { CreatorDashboardSkeleton } from "./CreatorDashboardSkeleton";
import { readDashboardSnapshot } from "./dashboardSnapshot";

/**
 * What stands in for the dashboard until it can be shown: the dashboard as
 * this account last left it, when it is kept (see dashboardSnapshot.ts), or
 * its placeholders. For the running app only: in a page that hydrates, the
 * document's own script puts the kept one in (`KeptDashboardInDocument`).
 */
export function KeptDashboard() {
  const [kept] = useState(() => readDashboardSnapshot(appBaseStylesheet));
  if (!kept) return <CreatorDashboardSkeleton />;
  return (
    <div
      data-dashboard-snapshot=""
      role="status"
      aria-label="Loading dashboard"
      className="contents"
    >
      {kept.styles.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="default" />
      ))}
      <div
        inert
        className="contents"
        // The app's own markup, kept in this browser for this account.
        dangerouslySetInnerHTML={{ __html: kept.html }}
      />
    </div>
  );
}

/** The same in a page built ahead of time, filled by the document's head. */
export function KeptDashboardInDocument() {
  return (
    <>
      <div
        data-dashboard-snapshot=""
        inert
        className="contents"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: "" }}
      />
      <div data-dashboard-shell="" className="contents">
        <CreatorDashboardSkeleton />
      </div>
    </>
  );
}
