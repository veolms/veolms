import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import type { ShortLink } from "@veolms/contracts";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "../../components/Button";
import {
  elevatedCardClasses,
  ElevatedCard,
} from "../../components/ElevatedCard";
import { getApiError } from "../../lib/api-error";
import { RowsSkeleton } from "../../marketing/MarketingSkeletons";
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import { formatCurrency } from "../../orders/orderHelpers";
import { useAddressFilters } from "../../marketing/useAddressFilters";
import { useCapabilities } from "../../services/authorization";
import { useShortLinks } from "../../services/links";
import { LinkDrawer } from "./LinkDetailsPanel";
import { LinkFiltersBar } from "./LinkFiltersBar";
import {
  DEFAULT_LINK_FILTERS,
  filterLinks,
  type LinkFilters,
} from "./linkFilters";
import { linkAddress } from "./linkStyles";
import { LinksTable } from "./LinksTable";

/** The address says which link is open (`?link=<id>`, or `new`). */
const ADDRESS_KEYS = ["link"] as const;
const NEW = "new";

function Summary({ links }: { links: readonly ShortLink[] }) {
  const total = (of: (link: ShortLink) => number) =>
    links.reduce((sum, link) => sum + of(link), 0);
  const sold = links.find((link) => link.results.amount);
  const items = [
    ["Links", links.length.toLocaleString()],
    ["Clicks", total((link) => link.visitCount).toLocaleString()],
    ["Orders", total((link) => link.results.orders).toLocaleString()],
    // Null for those who may not see sales.
    ...(links.some((link) => link.results.amount !== null)
      ? [
          [
            "Sales",
            formatCurrency(
              total((link) => link.results.amount ?? 0),
              sold?.results.currency ?? "INR",
            ),
          ] as const,
        ]
      : []),
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([label, value]) => (
        <ElevatedCard key={label} as="div" className="px-4 py-3">
          <dt className="text-[11px] font-bold tracking-wider text-(--muted) uppercase">
            {label}
          </dt>
          <dd className="mt-0.5 font-mono text-xl font-bold text-(--text)">
            {value}
          </dd>
        </ElevatedCard>
      ))}
    </dl>
  );
}

const newLinkButtonClass =
  "h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold";

/**
 * The links of the site, in Settings > Links and Marketing > Links: a table
 * with search and filters; a link's details, edit form and the new-link form
 * open in a drawer, as a student's do. For staff with `link.manage`.
 */
export function LinksManager({
  isAuthenticated,
  heading,
}: {
  isAuthenticated: boolean;
  /** Beside the "New link" button, where the page has no heading of its own. */
  heading?: ReactNode;
}) {
  const capabilities = useCapabilities({ enabled: isAuthenticated });
  const allowed = isAuthenticated && capabilities.can("link.manage");
  const links = useShortLinks({ enabled: allowed });
  const [filters, setFilters] = useState<LinkFilters>(DEFAULT_LINK_FILTERS);
  const [{ link: opened }, setAddress] = useAddressFilters(ADDRESS_KEYS);
  /** The open link now, for what finishes after it was asked for. */
  const openedRef = useRef(opened);
  useLayoutEffect(() => {
    openedRef.current = opened;
  }, [opened]);
  const [editing, setEditing] = useState(false);
  /** The address of the link just made, now on the clipboard. */
  const [copied, setCopied] = useState<string | null>(null);

  const all = links.data?.links;
  const shown = useMemo(
    () => (all ? filterLinks(all, filters) : []),
    [all, filters],
  );

  if (!capabilities.isFetched && isAuthenticated) {
    return <RowsSkeleton label="Loading links" />;
  }
  if (!allowed) {
    return (
      <ElevatedCard as="p" className="p-5 text-sm text-(--muted)">
        Links are managed by the academy&apos;s staff.
      </ElevatedCard>
    );
  }

  const open = (id: string) => {
    setEditing(false);
    setCopied(null);
    setAddress({ link: id });
  };
  // With the drawer open, the address changes beneath its own Back entry.
  const moveDrawerTo = (id: string) => beneathBackEntry(() => open(id));
  const close = () => moveDrawerTo("");
  const openLink = all?.find((link) => link.id === opened);
  const openIndex = openLink ? shown.indexOf(openLink) : -1;
  const stepTo = (index: number) => {
    const next = shown[index];
    if (next) moveDrawerTo(next.id);
  };
  const newButton = (
    <Button className={newLinkButtonClass} onClick={() => open(NEW)}>
      <Plus size={16} weight="bold" aria-hidden />
      New link
    </Button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-5" aria-label="Links">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {heading}
        <div className="ml-auto">{newButton}</div>
      </div>

      {links.isPending ? (
        <div className={elevatedCardClasses}>
          <RowsSkeleton label="Loading links" />
        </div>
      ) : links.isError ? (
        <p role="alert" className="text-sm text-rose-500">
          {getApiError(links.error).message}
        </p>
      ) : links.data.links.length === 0 ? (
        <ElevatedCard
          as="div"
          className="flex flex-col items-center gap-3 px-6 py-10 text-center"
        >
          <LinkSimple size={32} weight="duotone" className="text-(--accent)" />
          <p className="text-sm text-(--muted)">
            No links yet. Make one such as /nodejs for a course&apos;s syllabus.
          </p>
          {newButton}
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
            <LinksTable links={shown} onOpen={(link) => open(link.id)} />
          )}
        </>
      )}

      {(opened === NEW || openLink) && (
        <LinkDrawer
          link={openLink}
          justCopied={
            openLink !== undefined && copied === linkAddress(openLink)
          }
          editing={editing}
          onEdit={() => setEditing(true)}
          onEditDone={() => setEditing(false)}
          onCreated={(saved, copy) =>
            beneathBackEntry(() => {
              open(saved.id);
              void copy?.then((done) => done && setCopied(linkAddress(saved)));
            })
          }
          onDeleted={(id) => {
            // Another link may have been opened meanwhile.
            if (openedRef.current === id) close();
          }}
          onClose={close}
          step={{
            hasPrev: openIndex > 0,
            hasNext: openIndex >= 0 && openIndex < shown.length - 1,
            onPrev: () => stepTo(openIndex - 1),
            onNext: () => stepTo(openIndex + 1),
          }}
        />
      )}
    </div>
  );
}
