import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import type { ShortLink } from "@veolms/contracts";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router";

import { fullId } from "../../components/addressIds";
import { Button } from "../../components/Button";
import {
  elevatedCardClasses,
  ElevatedCard,
} from "../../components/ElevatedCard";
import { LoadError } from "../../components/LoadError";
import { InPanelSlot } from "../../components/PanelSlot";
import { SidePanel, SidePanelHeader } from "../../components/SidePanel";
import { usePanelItem } from "../../components/usePanelItem";
import { RowsSkeleton } from "../../marketing/MarketingSkeletons";
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import { formatCurrency } from "../../orders/orderHelpers";
import { useCapabilities } from "../../services/authorization";
import { useDeleteShortLink, useShortLinks } from "../../services/links";
import { LinkDetailsPanel } from "./LinkDetailsPanel";
import { LinkFiltersBar } from "./LinkFiltersBar";
import { LinkForm } from "./LinkForm";
import {
  DEFAULT_LINK_FILTERS,
  filterLinks,
  type LinkFilters,
} from "./linkFilters";
import { linkAddress } from "./linkStyles";
import { LinksTable } from "./LinksTable";

/** The address says which link is open (`?link=<id>`, or `new`). */
const PARAM = "link";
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
 * open in the side panel. Where it is shown, the page gives that
 * panel its place (`PanelSlotContext`). For staff with `link.manage`.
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
  const [searchParams] = useSearchParams();
  const named = searchParams.get(PARAM);
  // Long, as the link's own id is: the address writes it short.
  const opened = named && fullId(named);
  const isNew = opened === NEW;
  /** The open link now, for what finishes after it was asked for. */
  const openedRef = useRef(opened);
  useLayoutEffect(() => {
    openedRef.current = opened;
    return () => {
      openedRef.current = null;
    };
  }, [opened]);
  /** The address of the link just made, now on the clipboard. */
  const [copied, setCopied] = useState<string | null>(null);
  // Said only until that link's details are left.
  useEffect(
    () => (opened === NEW ? undefined : () => setCopied(null)),
    [opened],
  );
  // Here, not in the details: the previous and next buttons wait for it too.
  const remove = useDeleteShortLink();

  const all = links.data?.links;
  const shown = useMemo(
    () => (all ? filterLinks(all, filters) : []),
    [all, filters],
  );
  const panel = usePanelItem(PARAM, shown, (link) => link.id, all);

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

  // Over the page the panel has a Back entry: the address changes beneath it.
  const close = () => beneathBackEntry(panel.close);
  const { step } = panel.props;
  const newButton = (
    <Button className={newLinkButtonClass} onClick={() => panel.open(NEW)}>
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
          itemId={isNew ? NEW : panel.props.itemId}
          step={
            isNew
              ? undefined
              : {
                  ...step,
                  hasPrev: step.hasPrev && !remove.isPending,
                  hasNext: step.hasNext && !remove.isPending,
                }
          }
          noun="link"
          storageKey="veolms-link-panel-width"
          wideList
        >
          {isNew ? (
            <>
              <SidePanelHeader title="New link" />
              <LinkForm
                onCancel={close}
                onSaved={(saved, copy) => {
                  // Another link may have been opened meanwhile.
                  if (openedRef.current !== NEW) return;
                  beneathBackEntry(() => {
                    panel.open(saved.id);
                    void copy?.then(
                      (done) => done && setCopied(linkAddress(saved)),
                    );
                  });
                }}
              />
            </>
          ) : panel.item ? (
            <LinkDetailsPanel
              key={panel.item.id}
              link={panel.item}
              justCopied={copied === linkAddress(panel.item)}
              remove={remove}
              onDeleted={(id) => {
                if (openedRef.current === id) close();
              }}
            />
          ) : null}
        </SidePanel>
      </InPanelSlot>
    </div>
  );
}
