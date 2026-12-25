import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import type { ShortLink } from "@veolms/contracts";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import { LoadError } from "../../components/LoadError";
import { Button } from "../../components/Button";
import { ElevatedCard } from "../../components/ElevatedCard";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { InPanelSlot } from "../../components/PanelSlot";
import { SidePanel, SidePanelHeader } from "../../components/SidePanel";
import { usePanelItem } from "../../components/usePanelItem";
import { getApiError } from "../../lib/api-error";
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import { useCapabilities } from "../../services/authorization";
import { useShortLinks } from "../../services/links";
import { LinkDetailsPanel } from "./LinkDetailsPanel";
import { LinkFiltersBar } from "./LinkFiltersBar";
import { LinkForm } from "./LinkForm";
import {
  DEFAULT_LINK_FILTERS,
  filterLinks,
  type LinkFilters,
} from "./linkFilters";
import { siteHost } from "./linkStyles";
import { LinksTable } from "./LinksTable";

const NEW_LINK = "new";

function Summary({ links }: { links: readonly ShortLink[] }) {
  const active = links.filter((link) => link.isActive).length;
  const visits = links.reduce((total, link) => total + link.visitCount, 0);
  const items = [
    ["Links", links.length],
    ["Active", active],
    ["Paused", links.length - active],
    ["Visits", visits],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([label, value]) => (
        <ElevatedCard key={label} as="div" className="px-4 py-3">
          <dt className="text-[11px] font-bold tracking-wider text-(--muted) uppercase">
            {label}
          </dt>
          <dd className="mt-0.5 font-mono text-xl font-bold text-(--text)">
            {value.toLocaleString()}
          </dd>
        </ElevatedCard>
      ))}
    </dl>
  );
}

const newLinkButtonClass =
  "h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold";

/**
 * Settings > Links: short addresses on the site's own domain that redirect
 * to, or show, another page (docs/short-links.md). For staff with
 * `link.manage`. A table with search and filters; a link's details, edit
 * form and the new-link form open in the side panel.
 */
export function LinksSettings({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  const capabilities = useCapabilities({ enabled: isAuthenticated });
  const allowed = isAuthenticated && capabilities.can("link.manage");
  const links = useShortLinks({ enabled: allowed });
  const [filters, setFilters] = useState<LinkFilters>(DEFAULT_LINK_FILTERS);

  const all = links.data?.links;
  const shown = useMemo(
    () => (all ? filterLinks(all, filters) : []),
    [all, filters],
  );
  const panel = usePanelItem("link", shown, (link) => link.id, all);
  const [searchParams] = useSearchParams();
  const isNew = searchParams.get("link") === NEW_LINK;

  if (!capabilities.isFetched && isAuthenticated) {
    return <CenteredLoadingSpinner label="Loading links" />;
  }
  if (!allowed) {
    return (
      <ElevatedCard as="p" className="p-5 text-sm text-(--muted)">
        Links are managed by the academy&apos;s staff.
      </ElevatedCard>
    );
  }

  const openNew = () => panel.open(NEW_LINK);

  return (
    <div className="flex flex-col gap-5" aria-label="Links">
      <header className="flex flex-wrap items-start justify-between gap-3">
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
        <Button className={newLinkButtonClass} onClick={openNew}>
          <Plus size={16} weight="bold" aria-hidden />
          New link
        </Button>
      </header>

      {links.isPending ? (
        <CenteredLoadingSpinner label="Loading links" />
      ) : !links.data ? (
        <LoadError
          subject="your links"
          message="They are safe and still work. Check your connection and try again."
          error={links.error}
          onRetry={() => void links.refetch()}
        />
      ) : links.data.links.length === 0 ? (
        <ElevatedCard
          as="div"
          className="flex flex-col items-center gap-3 px-6 py-10 text-center"
        >
          <LinkSimple
            size={32}
            weight="duotone"
            className="text-(--accent-ink,var(--accent))"
          />
          <p className="text-sm text-(--muted)">
            No links yet. Make one such as /nodejs for a course&apos;s syllabus.
          </p>
          <Button className={newLinkButtonClass} onClick={openNew}>
            <Plus size={16} weight="bold" aria-hidden />
            New link
          </Button>
        </ElevatedCard>
      ) : (
        <>
          <Summary links={links.data.links} />
          <LinkFiltersBar filters={filters} onChange={setFilters} />
          {shown.length === 0 ? (
            <ElevatedCard
              as="p"
              className="p-6 text-center text-sm text-(--muted)"
            >
              No links match the search and filters.
            </ElevatedCard>
          ) : (
            <LinksTable
              links={shown}
              openId={panel.item?.id ?? null}
              onOpen={(link) => panel.open(link.id)}
            />
          )}
        </>
      )}

      <InPanelSlot>
        <SidePanel
          {...panel.props}
          itemId={isNew ? NEW_LINK : panel.props.itemId}
          step={isNew ? undefined : panel.props.step}
          noun="link"
          storageKey="veolms-link-panel-width"
          wideList
        >
          {isNew ? (
            <>
              <SidePanelHeader title="New link" />
              <LinkForm
                onCancel={() => beneathBackEntry(panel.close)}
                onSaved={(saved) =>
                  beneathBackEntry(() => panel.open(saved.id))
                }
              />
            </>
          ) : panel.item ? (
            <LinkDetailsPanel
              key={panel.item.id}
              link={panel.item}
              onClose={() => beneathBackEntry(panel.close)}
            />
          ) : null}
        </SidePanel>
      </InPanelSlot>
    </div>
  );
}
