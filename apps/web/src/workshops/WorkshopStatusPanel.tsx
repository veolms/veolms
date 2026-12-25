import { useState, type ReactNode } from "react";
import type { WorkshopAdmin, WorkshopPublishCheck } from "@veolms/contracts";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../components/Button";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import {
  fieldClass,
  workshopStatusClass,
  workshopStatusLabel,
  type WorkshopDisplayStatus,
} from "./workshopHelpers";

function displayStatus(workshop: WorkshopAdmin | null): WorkshopDisplayStatus {
  if (!workshop) return "draft";
  if (workshop.status === "cancelled") return "cancelled";
  if (workshop.status === "draft") return "draft";
  const now = Date.now();
  const sessions = workshop.sessions;
  if (sessions.some((session) => session.state === "live")) return "live";
  if (
    sessions.length > 0 &&
    sessions.every((session) => session.state === "ended")
  ) {
    return "past";
  }
  return sessions.length === 0 ? "upcoming" : now ? "upcoming" : "upcoming";
}

function statusCopy(
  status: WorkshopDisplayStatus,
  workshop: WorkshopAdmin | null,
) {
  switch (status) {
    case "draft":
      return workshop
        ? "Only the team can see this draft. Publish it when the sessions and meeting links are set."
        : "It saves on its own once it has a title and a time.";
    case "upcoming":
      return "Published. It is in its learners' workshops and calendars.";
    case "live":
      return "A session is live right now. Learners can join from the workshop page.";
    case "past":
      return "Every session has ended. Attach the recording so learners can watch it.";
    case "cancelled":
      return workshop?.cancelReason
        ? `Cancelled: ${workshop.cancelReason}`
        : "Cancelled.";
  }
}

/** Where the workshop stands, at the top of its panel. */
export function WorkshopStatusLine({
  workshop,
}: {
  /** Null while creating. */
  workshop: WorkshopAdmin | null;
}) {
  const status = displayStatus(workshop);
  return (
    <div className="text-[13px] leading-5 text-(--muted)">
      {workshop ? (
        <span
          className={`mb-1.5 inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${workshopStatusClass(status)}`}
        >
          {workshopStatusLabel(status)}
        </span>
      ) : null}
      <p className="m-0">{statusCopy(status, workshop)}</p>
      {workshop && workshop.registrationCount > 0 ? (
        <p className="m-0 mt-1 text-(--text)">
          {workshop.registrationCount === 1
            ? "1 learner joined or added"
            : `${workshop.registrationCount} learners joined or added`}
        </p>
      ) : null}
    </div>
  );
}

/** The panel's foot: how saving goes and, for a draft, publishing it. */
export function WorkshopPublish({
  workshop,
  publishCheck,
  isBusy,
  saveStatus,
  onPublish,
}: {
  /** Null while creating: nothing exists yet to publish. */
  workshop: WorkshopAdmin | null;
  publishCheck: WorkshopPublishCheck | undefined;
  isBusy: boolean;
  saveStatus: ReactNode;
  /** `announce`: email the details (course learners, or every learner). */
  onPublish: (announce: boolean) => void;
}) {
  // Only a course workshop's own learners are emailed unless the box is
  // cleared; emailing every learner is always a choice, and confirmed.
  const [announceChoice, setAnnounce] = useState<boolean | null>(null);
  const announce = announceChoice ?? Boolean(workshop?.courseId);
  const [confirmEmail, setConfirmEmail] = useState(false);
  const isDraft = !workshop || workshop.status === "draft";
  const issues = publishCheck?.issues ?? [];
  const ready = Boolean(workshop) && isDraft && issues.length === 0;

  return (
    <>
      {workshop && isDraft ? (
        <>
          <ul
            className="m-0 grid list-none gap-2 p-0"
            aria-label="Ready to publish?"
          >
            {issues.map((issue) => (
              <li
                key={`${issue.field}-${issue.message}`}
                className="flex items-start gap-2 text-[13px] text-(--muted)"
              >
                <WarningCircle
                  size={16}
                  className="mt-0.5 shrink-0 text-amber-500"
                />
                {issue.message}
              </li>
            ))}
            {publishCheck && issues.length === 0 ? (
              <li className="flex items-start gap-2 text-[13px] text-emerald-500">
                <CheckCircle
                  size={16}
                  weight="fill"
                  className="mt-0.5 shrink-0"
                />
                Everything is set. Publishing shows it to learners.
              </li>
            ) : null}
          </ul>
          {!workshop.publishedAt ? (
            <label className="flex cursor-pointer items-start gap-2 text-[13px] text-(--text)">
              <input
                type="checkbox"
                checked={announce}
                onChange={(event) => setAnnounce(event.target.checked)}
                className="mt-0.5 size-4 accent-(--accent)"
              />
              <span>
                {workshop.courseId
                  ? `Email the details and calendar invitation to learners of ${workshop.courseTitle ?? "its course"}`
                  : workshop.priceMinor
                    ? "Announce the seats to every learner by email"
                    : "Email the details and calendar invitation to every learner"}
              </span>
            </label>
          ) : null}
        </>
      ) : null}
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className="min-w-0">{saveStatus}</div>
        {isDraft ? (
          <Button
            onClick={() =>
              announce ? setConfirmEmail(true) : onPublish(false)
            }
            disabled={isBusy || !ready}
          >
            Publish
          </Button>
        ) : null}
      </div>
      <ConfirmActionModal
        id="workshop-publish-email"
        isOpen={confirmEmail}
        onClose={() => setConfirmEmail(false)}
        onConfirm={() => {
          setConfirmEmail(false);
          onPublish(true);
        }}
        icon={EnvelopeSimple}
        iconWeight="regular"
        title={
          workshop?.courseId
            ? `Email learners of ${workshop.courseTitle ?? "the course"}?`
            : "Email every learner?"
        }
        description={
          workshop?.courseId
            ? "Publishing sends the details and a calendar invitation to every learner of this course. Emails can't be taken back."
            : "Publishing sends the details to every learner on your academy, not only those interested. Emails can't be taken back. To publish quietly, cancel and clear the email box."
        }
        cancelLabel="Cancel"
        confirmLabel="Publish and email"
        pendingLabel="Publishing…"
        isPending={isBusy}
      />
    </>
  );
}

/** What else can be done with a workshop: email, unpublish, cancel, delete. */
export function WorkshopManageActions({
  workshop,
  isBusy,
  onEmailLearners,
  onUnpublish,
  onCancel,
  onDelete,
}: {
  workshop: WorkshopAdmin;
  isBusy: boolean;
  /** Email the details again: everyone in it, or every learner. */
  onEmailLearners: (audience: "registered" | "all") => void;
  onUnpublish: () => void;
  onCancel: (reason: string, refundPaid: boolean) => void;
  onDelete: () => void;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [refundPaid, setRefundPaid] = useState(true);
  const isPaid = (workshop.priceMinor ?? 0) > 0;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmEmailAll, setConfirmEmailAll] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const status = displayStatus(workshop);

  return (
    <div className="grid gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-5">
      {workshop.status === "published" && status !== "past" ? (
        emailOpen ? (
          <div className="grid gap-2 rounded-xl border border-(--border) bg-(--surface-strong) p-3">
            <p className="m-0 text-[13px] font-medium text-(--text)">
              Email the details, with the calendar invitation, to:
            </p>
            <Button
              onClick={() => {
                setEmailOpen(false);
                onEmailLearners("registered");
              }}
              disabled={isBusy}
              className="w-full"
            >
              {workshop.courseId ? "The course's learners" : "Everyone in it"}
            </Button>
            <Button
              onClick={() => {
                setEmailOpen(false);
                setConfirmEmailAll(true);
              }}
              disabled={isBusy}
              variant="quiet"
              elevation="flat"
              className="w-full"
            >
              Every learner
            </Button>
            <Button
              onClick={() => setEmailOpen(false)}
              variant="quiet"
              elevation="flat"
              className="w-full"
            >
              Not now
            </Button>
          </div>
        ) : (
          <Button
            onClick={() => setEmailOpen(true)}
            disabled={isBusy}
            variant="quiet"
            elevation="flat"
            className="w-full"
          >
            <EnvelopeSimple size={16} weight="bold" />
            Email learners the details
          </Button>
        )
      ) : null}
      {workshop.status === "published" ? (
        <Button
          onClick={onUnpublish}
          disabled={isBusy}
          variant="quiet"
          elevation="flat"
          className="w-full"
        >
          Unpublish
        </Button>
      ) : null}
      {workshop.status !== "cancelled" ? (
        cancelOpen ? (
          <div className="grid gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
            <label
              htmlFor="workshop-cancel-reason"
              className="text-[13px] font-medium text-(--text)"
            >
              Why is it cancelled? Registrants are told.
            </label>
            <textarea
              id="workshop-cancel-reason"
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              rows={3}
              maxLength={500}
              placeholder="The host is unwell; we will announce a new date."
              className={`${fieldClass} h-auto w-full py-2`}
            />
            {isPaid ? (
              <label className="flex cursor-pointer items-start gap-2 text-[13px] text-(--text)">
                <input
                  type="checkbox"
                  checked={refundPaid}
                  onChange={(event) => setRefundPaid(event.target.checked)}
                  className="mt-0.5 size-4 accent-(--accent)"
                />
                <span>
                  Refund every paid registration now (the usual refund flow, one
                  order at a time).
                </span>
              </label>
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="danger"
                disabled={isBusy || cancelReason.trim().length < 3}
                onClick={() => {
                  onCancel(cancelReason.trim(), isPaid && refundPaid);
                  setCancelOpen(false);
                }}
              >
                Cancel workshop
              </Button>
              <Button
                variant="quiet"
                elevation="flat"
                disabled={isBusy}
                onClick={() => setCancelOpen(false)}
              >
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <Button
            onClick={() => setCancelOpen(true)}
            disabled={isBusy}
            variant="danger"
            elevation="flat"
            className="w-full"
          >
            Cancel workshop…
          </Button>
        )
      ) : null}
      {workshop.status !== "published" ? (
        <button
          type="button"
          onClick={() => setDeleteOpen(true)}
          disabled={isBusy}
          className="mt-1 text-[13px] font-medium text-(--muted) hover:text-rose-500 cursor-pointer disabled:opacity-50"
        >
          Delete this workshop
        </button>
      ) : null}
      <ConfirmActionModal
        id="workshop-email-all"
        isOpen={confirmEmailAll}
        onClose={() => setConfirmEmailAll(false)}
        onConfirm={() => {
          setConfirmEmailAll(false);
          onEmailLearners("all");
        }}
        icon={EnvelopeSimple}
        iconWeight="regular"
        title="Email every learner?"
        description="The details go to every learner on your academy, not only those in this workshop. Emails can't be taken back."
        cancelLabel="Cancel"
        confirmLabel="Email every learner"
        pendingLabel="Sending…"
        isPending={isBusy}
      />
      <ConfirmDeleteModal
        isOpen={deleteOpen}
        title="Delete this workshop?"
        message="The draft and its sessions are removed."
        confirmLabel="Delete workshop"
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false);
          onDelete();
        }}
      />
    </div>
  );
}
