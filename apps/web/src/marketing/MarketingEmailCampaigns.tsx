import {
  MARKETING_THEME_COLORS,
  type MarketingEmailSummary,
  type MarketingTemplateKey,
  type MarketingTheme,
} from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import {
  useCreateMarketingEmail,
  useDeleteMarketingEmail,
  useMarketingEmails,
} from "../services/marketing";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { surfaceClass } from "../workshops/workshopHelpers";
import {
  TEMPLATE_CHOICES,
  emailStatusClass,
  emailStatusLabel,
  formatCount,
  formatWhen,
  marketingEmailPath,
  rateOf,
} from "./marketingHelpers";
import { MarketingOverviewCard } from "./MarketingOverviewCard";
import { MarketingToolbar } from "./MarketingToolbar";
import {
  EmptyState,
  ErrorBanner,
  LoadFailed,
  divideClass,
} from "./marketingUi";
import { useFollowUp } from "./useFollowUp";

/** A template's look in miniature: its page, card, lines and button. */
function TemplateThumb({ theme }: { theme: MarketingTheme }) {
  const colors = MARKETING_THEME_COLORS[theme];
  return (
    <span
      aria-hidden="true"
      className="grid h-14 w-12 shrink-0 place-items-center rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
      style={{ backgroundColor: colors.page }}
    >
      <span
        className="grid w-9 gap-1 rounded-[5px] border p-1.5"
        style={{ backgroundColor: colors.card, borderColor: colors.cardBorder }}
      >
        <span
          className="block h-1 w-5 rounded-full"
          style={{ backgroundColor: colors.text }}
        />
        <span
          className="block h-0.5 w-full rounded-full opacity-70"
          style={{ backgroundColor: colors.muted }}
        />
        <span
          className="block h-0.5 w-4/5 rounded-full opacity-70"
          style={{ backgroundColor: colors.muted }}
        />
        <span
          className="mt-0.5 block h-1.5 w-4 rounded-sm"
          style={{ backgroundColor: colors.accent }}
        />
      </span>
    </span>
  );
}

function EmailRow({
  email,
  onOpen,
  onDelete,
}: {
  email: MarketingEmailSummary;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const sentOrSending =
    email.status === "sent" ||
    email.status === "sending" ||
    email.status === "cancelled";
  const when =
    email.status === "scheduled" && email.scheduledAt
      ? `Sends ${formatWhen(email.scheduledAt)}`
      : email.startedAt
        ? `Sent ${formatWhen(email.startedAt)}`
        : `Edited ${formatWhen(email.updatedAt)}`;
  return (
    <li className="group/row relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${email.name}`}
        className="grid w-full cursor-pointer gap-3 border-none bg-transparent px-4 py-3.5 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:outline-none sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-7 sm:py-4"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 truncate text-sm font-semibold text-(--text) sm:text-[15px]">
              {email.name}
            </h3>
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${emailStatusClass(email.status)}`}
            >
              {emailStatusLabel(email.status)}
            </span>
          </div>
          <p className="mt-0.5 mb-0 truncate text-xs text-(--muted)">
            {email.subject || "No subject yet"}
          </p>
          <p className="mt-1 mb-0 text-xs text-(--text-secondary,var(--muted))">
            {when}
          </p>
        </div>
        <div className="flex items-center gap-5 pr-8 sm:pr-10">
          {sentOrSending ? (
            <dl className="m-0 grid grid-cols-3 gap-5 text-right">
              {(
                [
                  ["Sent", formatCount(email.stats.sent)],
                  ["Opened", rateOf(email.stats.opened, email.stats)],
                  ["Clicked", rateOf(email.stats.clicked, email.stats)],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[11px] text-(--muted)">{label}</dt>
                  <dd className="m-0 text-sm font-semibold text-(--text)">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-(--accent)">
              Edit
              <ArrowRight size={14} weight="bold" />
            </span>
          )}
        </div>
      </button>
      {email.status !== "sending" ? (
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${email.name}`}
          title="Delete"
          className="absolute top-1/2 right-3 inline-flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-(--muted) opacity-0 transition-colors group-hover/row:opacity-100 hover:bg-rose-500/10 hover:text-rose-500 focus-visible:opacity-100 max-[768px]:opacity-100 sm:right-5"
        >
          <Trash size={16} />
        </button>
      ) : null}
    </li>
  );
}

/** Email's first part: how it is going, and every email sent or drafted. */
export function MarketingEmailCampaigns({
  onNavigatePage,
  setNotice,
}: {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const list = useMarketingEmails();
  const create = useCreateMarketingEmail();
  const remove = useDeleteMarketingEmail();
  const [asking, setAsking] = useState(false);
  const followUp = useFollowUp();
  const picking = asking || followUp.days !== null;
  const [template, setTemplate] = useState<MarketingTemplateKey>("blank");
  const [deleting, setDeleting] = useState<MarketingEmailSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  function stopPicking() {
    setAsking(false);
    followUp.clear();
  }

  async function start() {
    try {
      const created = await create.mutateAsync({
        template,
        ...(followUp.days === null
          ? {}
          : {
              audience: {
                segment: { type: "leads", days: followUp.days },
                excludeCourseIds: [],
              },
            }),
      });
      stopPicking();
      onNavigatePage?.(marketingEmailPath(created.id));
    } catch (failure) {
      setError(getApiError(failure).message);
    }
  }

  const emails = list.data?.emails ?? [];
  return (
    <>
      <MarketingToolbar
        channel="email"
        section="campaigns"
        onNavigatePage={onNavigatePage}
      >
        <Button onClick={() => setAsking(true)}>
          <Plus size={16} weight="bold" />
          New campaign
        </Button>
      </MarketingToolbar>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {emails.length ? <MarketingOverviewCard channel="email" /> : null}
      <section className={surfaceClass} aria-label="Campaigns">
        {list.isLoading ? (
          <CenteredLoadingSpinner
            label="Loading emails"
            className="min-h-40 py-16"
          />
        ) : list.isError ? (
          <LoadFailed
            text="The campaigns couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : emails.length === 0 ? (
          <EmptyState
            icon={EnvelopeSimple}
            title="Send your first email"
            text="Start from a template, choose who gets it, and send it now or later."
          >
            <Button onClick={() => setAsking(true)}>
              <Plus size={16} weight="bold" />
              New campaign
            </Button>
          </EmptyState>
        ) : (
          <ul
            className={`m-0 list-none overflow-hidden rounded-[inherit] p-0 ${divideClass}`}
          >
            {emails.map((email) => (
              <EmailRow
                key={email.id}
                email={email}
                onOpen={() => onNavigatePage?.(marketingEmailPath(email.id))}
                onDelete={() => setDeleting(email)}
              />
            ))}
          </ul>
        )}
      </section>

      <ConfirmActionModal
        id="marketing-template"
        isOpen={picking}
        isPending={create.isPending}
        onClose={stopPicking}
        onConfirm={() => void start()}
        icon={EnvelopeSimple}
        title={followUp.days === null ? "New email" : "Email your leads"}
        description="Pick a starting point. You can change every word."
        cancelLabel="Cancel"
        confirmLabel="Start writing"
        pendingLabel="Creating…"
      >
        <div
          role="radiogroup"
          aria-label="Template"
          className="grid gap-2 text-left sm:grid-cols-2"
        >
          {TEMPLATE_CHOICES.map((choice) => (
            <button
              key={choice.key}
              type="button"
              role="radio"
              aria-checked={template === choice.key}
              onClick={() => setTemplate(choice.key)}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                template === choice.key
                  ? "border-(--accent) bg-(--accent)/8"
                  : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent hover:border-(--accent)/40"
              }`}
            >
              <TemplateThumb theme={choice.theme} />
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-(--text)">
                  {choice.title}
                </span>
                <span className="mt-0.5 block text-[12px] leading-snug text-(--muted)">
                  {choice.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      </ConfirmActionModal>

      <ConfirmDeleteModal
        isOpen={deleting !== null}
        title="Delete this email?"
        message={
          deleting?.status === "scheduled"
            ? "It is scheduled; deleting it means it won't be sent."
            : "Its draft or results are removed from this list."
        }
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          void remove
            .mutateAsync(target.id)
            .then(() => setNotice?.(`Deleted “${target.name}”.`))
            .catch((failure: unknown) =>
              setError(getApiError(failure).message),
            );
        }}
      />
    </>
  );
}
