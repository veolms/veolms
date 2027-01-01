import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";

import { LinksManager } from "./LinksManager";
import { siteHost } from "./linkStyles";

/**
 * Settings > Links: short addresses on the site's own domain that redirect
 * to, or show, another page (docs/short-links.md).
 */
export function LinksSettings({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  return (
    <LinksManager
      isAuthenticated={isAuthenticated}
      heading={
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--accent)/12 text-(--accent-ink,var(--accent))">
            <LinkSimple size={22} weight="duotone" aria-hidden />
          </span>
          <div>
            <h2 className="text-lg font-bold text-(--text)">Links</h2>
            <p className="text-sm text-(--muted)">
              Short addresses on {siteHost() || "this site"} that send visitors
              to another page, or show it here.
            </p>
          </div>
        </div>
      }
    />
  );
}
