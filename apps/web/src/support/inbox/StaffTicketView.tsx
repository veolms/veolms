import {
  isSitePath,
  type SupportTicketDetail,
} from "@veolms/contracts/support";
import { Link } from "react-router";

import { TimeAgo } from "../../components/TimeAgo";
import { DiscussionAvatar } from "../../learning/DiscussionAvatar";
import { SupportMessageBody } from "../SupportConversation";
import {
  RatingFace,
  SUPPORT_CATEGORIES,
  SUPPORT_RATINGS,
} from "../supportCatalog";
import { Fold } from "./Fold";
import { TicketActivity } from "./TicketActivity";
import { TicketProperties, type TicketField } from "./TicketProperties";
import { CategoryIcon } from "./useTicketFieldOptions";

/**
 * One report or feedback as the team works on it: what was sent, who sent
 * it, its values, the conversation, then its history and the device.
 */
export function StaffTicketView({
  ticket,
  repeats,
  canManage,
  openField,
  onOpenFieldChange,
  onOpenRepeat,
}: {
  ticket: SupportTicketDetail;
  /** The reports of its row, when the same error came several times. */
  repeats: readonly { id: string; number: number }[];
  canManage: boolean;
  openField: TicketField | null;
  onOpenFieldChange: (field: TicketField | null) => void;
  onOpenRepeat: (ticketId: string) => void;
}) {
  const category = SUPPORT_CATEGORIES[ticket.category];
  const rating = SUPPORT_RATINGS.find((item) => item.value === ticket.rating);
  const what = ticket.kind === "problem" ? "The report" : "The feedback";
  return (
    <div className="flex flex-col gap-4.5">
      <section
        aria-label={what}
        className="rounded-2xl bg-(--surface-strong) p-4"
      >
        <h2 className="sr-only">{ticket.title}</h2>
        <p className="m-0 flex items-center gap-2 text-[0.8125rem]/5">
          <CategoryIcon category={ticket.category} />
          <span
            className="min-w-0 truncate font-semibold"
            // A little of the text's colour: the pink ones are faint on this card.
            style={{
              color: `color-mix(in srgb, ${category.color} 85%, var(--text))`,
            }}
          >
            {category.label}
          </span>
          <span className="ml-auto shrink-0 text-xs text-(--muted)">
            <TimeAgo value={ticket.createdAt} />
          </span>
        </p>
        <div className="mt-2">
          <SupportMessageBody
            content={ticket.content}
            attachments={ticket.attachments}
            label={what}
            className="text-base/6.25! font-semibold text-(--text)! [overflow-wrap:anywhere]"
            attachmentsClassName="[&_[data-attachment-type=image]]:w-full! [&_[data-attachment-type=image]>button]:aspect-auto! [&_[data-attachment-type=image]>button]:h-37.5 [&_[data-attachment-type=image]>div]:absolute [&_[data-attachment-type=image]>div]:bottom-2 [&_[data-attachment-type=image]>div]:left-2 [&_[data-attachment-type=image]>div]:max-w-[calc(100%-1rem)] [&_[data-attachment-type=image]>div]:rounded-lg [&_[data-attachment-type=image]>div]:bg-(--surface) [&_[data-attachment-type=image]>div]:py-0 [&_[data-attachment-type=image]>div]:pr-1 [&_[data-attachment-type=image]_img]:object-top [&_[data-attachment-type=image]_p+p]:hidden"
          />
        </div>
        {ticket.pageLabel ? (
          <p className="m-0 mt-2.5 text-xs/4.5 [overflow-wrap:anywhere] text-(--muted)">
            {ticket.kind === "problem" ? "Sent from " : "About "}
            {isSitePath(ticket.pagePath) ? (
              <Link
                to={ticket.pagePath}
                className="font-medium text-inherit underline decoration-[color-mix(in_srgb,var(--text)_30%,transparent)] underline-offset-3 hover:text-(--text)"
              >
                {ticket.pageLabel}
              </Link>
            ) : (
              ticket.pageLabel
            )}
          </p>
        ) : null}
      </section>

      {repeats.length > 1 ? (
        <nav aria-label="The same error" className="text-[0.8125rem]/5">
          <p className="m-0 text-(--muted)">
            The player sent this error {repeats.length} times.
            {canManage
              ? " A change here is for the open one only; in the list it is for all."
              : null}
          </p>
          <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
            {repeats.map((repeat) => (
              <li key={repeat.id}>
                <button
                  type="button"
                  aria-current={repeat.id === ticket.id || undefined}
                  onClick={() => onOpenRepeat(repeat.id)}
                  className="h-8 rounded-lg bg-(--surface-strong) px-2.5 font-mono! text-xs! font-semibold! text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) aria-[current=true]:bg-(--text) aria-[current=true]:text-(--canvas) max-[780px]:h-11"
                >
                  #{repeat.number}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      <div className="flex items-center gap-3">
        <DiscussionAvatar
          src={ticket.requester.avatarUrl}
          className="size-11"
        />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[1.0625rem]/6 font-bold tracking-[-0.01em] [overflow-wrap:anywhere] text-(--text)">
            {ticket.requester.name}
          </p>
          {ticket.requester.email ? (
            <a
              href={`mailto:${ticket.requester.email}`}
              className="block truncate text-[0.8125rem]/5 text-(--muted) hover:text-(--text)"
            >
              {ticket.requester.email}
            </a>
          ) : null}
          {ticket.kind === "feedback" ? (
            <p className="m-0 text-xs/4.5 text-(--muted)">
              {ticket.contactAllowed
                ? "Open to a follow-up"
                : "Prefers no follow-up"}
            </p>
          ) : null}
        </div>
        {rating ? (
          <span
            role="img"
            aria-label={`Rating: ${rating.label}`}
            title={rating.label}
            className="shrink-0"
            style={{ color: rating.color }}
          >
            <RatingFace rating={rating.value} size={32} />
          </span>
        ) : null}
      </div>

      <TicketProperties
        ticket={ticket}
        canManage={canManage}
        openField={openField}
        onOpenFieldChange={onOpenFieldChange}
      />

      <TicketActivity
        ticket={ticket}
        canManage={canManage}
        onHandOff={() => onOpenFieldChange("assignee")}
      />

      {ticket.technical ? (
        <Fold
          title="Student's device"
          summary={[ticket.technical.browser, ticket.technical.os]
            .filter(Boolean)
            .join(", ")}
        >
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.8125rem]">
            {(
              [
                ["Browser", ticket.technical.browser],
                ["System", ticket.technical.os],
                ["Screen", ticket.technical.screen],
                ["Page", ticket.pagePath],
                ["User agent", ticket.technical.userAgent],
              ] as const
            ).map(([term, value]) =>
              value ? (
                <div key={term} className="contents">
                  <dt className="text-(--muted)">{term}</dt>
                  <dd className="m-0 [overflow-wrap:anywhere] text-(--text-secondary)">
                    {value}
                  </dd>
                </div>
              ) : null,
            )}
          </dl>
        </Fold>
      ) : null}
    </div>
  );
}
