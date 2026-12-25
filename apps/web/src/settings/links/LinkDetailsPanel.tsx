import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { WhatsappLogoIcon as WhatsappLogo } from "@phosphor-icons/react/WhatsappLogo";
import { DEFAULT_OFFER_TITLE, type ShortLink } from "@veolms/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { MfaQrCode } from "../../auth/MfaQrCode";
import { Button } from "../../components/Button";
import { useModalLayer } from "../../components/layers/useModalLayer";
import {
  SlideOverPanel,
  SlideOverStepButtons,
} from "../../components/SlideOverPanel";
import { TimeAgo } from "../../components/TimeAgo";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { getApiError } from "../../lib/api-error";
import { CHANNEL_LOOKS } from "../../marketing/sources/channels";
import { scheduleActiveLayerRestoration } from "../../navigation/useBackDismiss";
import { formatCurrency } from "../../orders/orderHelpers";
import { useDeleteShortLink, useUpdateShortLink } from "../../services/links";
import { LinkStatusBadge, LinkTypeBadge, useCopiedText } from "./LinkBadges";
import { LinkForm } from "./LinkForm";
import {
  formatLinkDate,
  linkAddress,
  linkIconButtonClass,
  opensOwnPage,
} from "./linkStyles";

const sectionLabel =
  "mb-1.5 text-[11px] font-bold tracking-wider text-(--muted) uppercase";

function AddressRow({
  label,
  href,
  copied,
  onCopy,
}: {
  label: string;
  href: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div>
      <p className={sectionLabel}>{label}</p>
      <div className="flex items-center gap-1 rounded-xl border border-(--border) bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] py-1 pr-1 pl-3">
        <span
          className="min-w-0 flex-1 truncate font-mono text-sm text-(--text)"
          title={href}
        >
          {href}
        </span>
        <button
          type="button"
          onClick={onCopy}
          aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
          title={copied ? "Copied" : "Copy"}
          className={linkIconButtonClass}
        >
          {copied ? (
            <Check size={16} weight="bold" className="text-(--success)" />
          ) : (
            <Copy size={16} weight="bold" />
          )}
        </button>
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${label}`}
          title="Open in a new tab"
          className={linkIconButtonClass}
        >
          <ArrowSquareOut size={16} weight="bold" />
        </a>
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-(--border) bg-(--card-surface) p-3">
      <p className="text-[11px] font-bold tracking-wider text-(--muted) uppercase">
        {label}
      </p>
      <div className="mt-1 text-sm font-semibold text-(--text)">{children}</div>
    </div>
  );
}

const actionClass =
  "inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] px-4 text-sm font-semibold";
const quietActionClass = `${actionClass} border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-(--text) no-underline transition-colors hover:bg-(--hover)`;

/** The address to give out, large, with the ways of passing it on. */
function ShareAddress({
  address,
  copied,
  onCopy,
}: {
  address: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="grid gap-3">
      <p className="m-0 font-mono text-xl font-bold break-all text-(--text)">
        {address.replace(/^https?:\/\//u, "")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button className={actionClass} onClick={onCopy}>
          {copied ? (
            <Check size={16} weight="bold" aria-hidden />
          ) : (
            <Copy size={16} weight="bold" aria-hidden />
          )}
          {copied ? "Copied" : "Copy"}
        </Button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(address)}`}
          target="_blank"
          rel="noreferrer"
          className={quietActionClass}
        >
          <WhatsappLogo size={16} weight="bold" aria-hidden />
          Share on WhatsApp
        </a>
        <a
          href={address}
          target="_blank"
          rel="noreferrer"
          className={quietActionClass}
        >
          <ArrowSquareOut size={16} weight="bold" aria-hidden />
          Open
        </a>
      </div>
      {/* White around it, so a phone can scan it in a dark theme too. */}
      <div
        aria-hidden="true"
        className="w-fit rounded-xl bg-white p-3 leading-none"
      >
        <MfaQrCode value={address} size={160} />
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-(--muted)">{label}</dt>
      <dd className="m-0 min-w-0 text-right font-semibold break-words text-(--text)">
        {children}
      </dd>
    </div>
  );
}

/**
 * The Links drawer: the new-link form, or a link's details with previous and
 * next buttons to step through the table. It stays mounted from one link to
 * the next, so it has one Back entry, and on closing the focus returns to
 * what opened it.
 */
export function LinkDrawer({
  link,
  justCopied,
  editing,
  onEdit,
  onEditDone,
  onCreated,
  onDeleted,
  onClose,
  step,
}: {
  /** None for a new link. */
  link: ShortLink | undefined;
  /** It was just made, and its address copied. */
  justCopied: boolean;
  editing: boolean;
  onEdit: () => void;
  onEditDone: () => void;
  onCreated: (link: ShortLink, copy?: Promise<boolean>) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
  step: {
    hasPrev: boolean;
    hasNext: boolean;
    onPrev: () => void;
    onNext: () => void;
  };
}) {
  const panelRef = useRef<HTMLElement>(null);
  useModalLayer(panelRef, onClose);
  // The address changed under the drawer: its Back entry goes on top again.
  useEffect(scheduleActiveLayerRestoration, [link?.id]);
  // The button pressed may be gone or disabled now: the focus stays in here.
  useEffect(() => {
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      (active instanceof HTMLButtonElement && active.disabled)
    )
      panelRef.current?.focus({ preventScroll: true });
  }, [link?.id, editing]);
  // Here, not in the details: the previous and next buttons wait for it too.
  const remove = useDeleteShortLink();

  return (
    <SlideOverPanel
      panelRef={panelRef}
      className="max-w-[500px] outline-none"
      label={link ? `Link ${link.path}` : "New link"}
      title={
        link
          ? (link.name ?? <span className="font-mono">{link.path}</span>)
          : "New link"
      }
      onClose={onClose}
      headerActions={
        link && !editing ? (
          <SlideOverStepButtons
            {...step}
            hasPrev={step.hasPrev && !remove.isPending}
            hasNext={step.hasNext && !remove.isPending}
            noun="link"
          />
        ) : null
      }
      headerContent={
        link && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <LinkTypeBadge link={link} />
            <LinkStatusBadge isActive={link.isActive} />
          </div>
        )
      }
    >
      {link ? (
        <LinkDetails
          key={link.id}
          link={link}
          justCopied={justCopied}
          editing={editing}
          onEdit={onEdit}
          onEditDone={onEditDone}
          remove={remove}
          onDeleted={onDeleted}
        />
      ) : (
        <LinkForm onCancel={onClose} onSaved={onCreated} />
      )}
    </SlideOverPanel>
  );
}

/**
 * A link's details, as a student's are: the address to share, what it gives
 * and what came of it; pause or resume, edit (the form takes their place) and
 * delete.
 */
function LinkDetails({
  link,
  justCopied,
  editing,
  onEdit,
  onEditDone,
  remove,
  onDeleted,
}: {
  link: ShortLink;
  justCopied: boolean;
  editing: boolean;
  onEdit: () => void;
  onEditDone: () => void;
  remove: ReturnType<typeof useDeleteShortLink>;
  onDeleted: (id: string) => void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateShortLink();
  const { copied, copy } = useCopiedText();
  const address = linkAddress(link);
  const { results } = link;
  const hasMessage = Boolean(
    link.couponCode ||
    link.offerTitle ||
    link.offerMessage ||
    (link.celebration && link.celebration !== "none"),
  );

  const toggleActive = () => {
    setError(null);
    update.mutate(
      { id: link.id, body: { isActive: !link.isActive } },
      { onError: (caught) => setError(getApiError(caught).message) },
    );
  };

  return (
    <>
      {editing ? (
        <LinkForm
          key={link.id}
          link={link}
          onCancel={onEditDone}
          onSaved={onEditDone}
        />
      ) : (
        <>
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
            <ShareAddress
              address={address}
              copied={justCopied || copied === "address"}
              onCopy={() => void copy("address", address)}
            />

            <div className="grid grid-cols-2 gap-3">
              <Stat label="Clicks">
                <span className="font-mono">
                  {link.visitCount.toLocaleString()}
                </span>
              </Stat>
              {opensOwnPage(link) && (
                <>
                  <Stat label="Visitors">
                    <span className="font-mono">
                      {results.visitors.toLocaleString()}
                    </span>
                  </Stat>
                  <Stat label="Orders">
                    <span className="font-mono">
                      {results.orders.toLocaleString()}
                    </span>
                    {results.freeOrders > 0 && (
                      <span className="ml-1.5 text-xs font-normal text-(--muted)">
                        +{results.freeOrders.toLocaleString()} free
                      </span>
                    )}
                  </Stat>
                  {results.amount !== null && (
                    <Stat label="Sales">
                      <span className="font-mono">
                        {formatCurrency(results.amount, results.currency)}
                      </span>
                    </Stat>
                  )}
                </>
              )}
            </div>

            <AddressRow
              label="Opens"
              href={link.destination}
              copied={copied === "destination"}
              onCopy={() => void copy("destination", link.destination)}
            />
            {link.mode === "rewrite" && (
              <p className="-mt-2 text-xs text-(--muted)">
                Visitors see that page at the short address;
                {link.keepStorage
                  ? " it keeps its own settings, so it shares this site's storage and sign-in."
                  : " it runs sandboxed, apart from this site."}
              </p>
            )}

            <dl className="m-0 divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              {link.channel && (
                <Fact label="Shared on">
                  {CHANNEL_LOOKS[link.channel].label}
                </Fact>
              )}
              {link.couponCode && <Fact label="Coupon">{link.couponCode}</Fact>}
              {hasMessage && (
                <Fact label="Message">
                  {link.offerTitle ?? DEFAULT_OFFER_TITLE}
                  {link.offerMessage && (
                    <span className="block font-normal text-(--muted)">
                      {link.offerMessage}
                    </span>
                  )}
                </Fact>
              )}
              <Fact label="Last click">
                {link.lastVisitedAt ? (
                  <TimeAgo value={link.lastVisitedAt} />
                ) : (
                  "Never"
                )}
              </Fact>
              <Fact label="Created">
                {formatLinkDate(link.createdAt)}
                {link.createdBy?.name && ` by ${link.createdBy.name}`}
              </Fact>
            </dl>

            {error && (
              <p role="alert" className="text-sm font-semibold text-rose-500">
                {error}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] p-4 sm:px-6">
            <Button
              variant="danger"
              className="h-10 gap-1.5 rounded-[10px] px-3 text-sm font-semibold"
              disabled={remove.isPending}
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash size={16} weight="bold" aria-hidden />
              Delete
            </Button>
            <span className="flex-1" />
            <Button
              variant="quiet"
              className="h-10 gap-1.5 rounded-[10px] px-3 text-sm font-semibold"
              disabled={update.isPending || remove.isPending}
              onClick={toggleActive}
            >
              {link.isActive ? (
                <Pause size={16} weight="bold" aria-hidden />
              ) : (
                <Play size={16} weight="bold" aria-hidden />
              )}
              {link.isActive ? "Pause" : "Resume"}
            </Button>
            <Button
              className="h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
              disabled={remove.isPending}
              onClick={onEdit}
            >
              <PencilSimple size={16} weight="bold" aria-hidden />
              Edit
            </Button>
          </div>
        </>
      )}

      <ConfirmDeleteModal
        isOpen={confirmingDelete}
        title={`Delete ${link.path}?`}
        message="The address stops working at once. This cannot be undone."
        confirmLabel="Delete link"
        onClose={() => setConfirmingDelete(false)}
        onConfirm={() => {
          setConfirmingDelete(false);
          // Not `mutate`'s callbacks: the refreshed list removes these
          // details before they would run.
          void remove.mutateAsync(link.id).then(
            () => onDeleted(link.id),
            (caught) => setError(getApiError(caught).message),
          );
        }}
      />
    </>
  );
}
