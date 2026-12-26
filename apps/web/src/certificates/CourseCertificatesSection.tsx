import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import type { StaffCertificate } from "@veolms/contracts";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";

import { Button } from "../components/Button";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { SidePanel, useSidePanel } from "../components/SidePanel";
import { useBesidePanel } from "../courses/course-edit/besidePanel";
import { useBackDismiss } from "../navigation/useBackDismiss";
import {
  useCourseCertificates,
  useIssueCertificate,
  useRestoreCertificate,
  useRevokeCertificate,
} from "../services/certificates";
import { useCourseEditor } from "../services/courses";
import { IssueCertificateForm } from "./IssueCertificateForm";
import { RevokeCertificateDialog } from "./RevokeCertificateDialog";
import {
  certificateInputClass,
  certificatePath,
  downloadCertificatePdf,
  formatCertificateDate,
} from "./certificateUi";

const iconButtonClass =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:cursor-default disabled:opacity-50 max-sm:size-11";

/**
 * The course editor's list of the certificates issued for the course,
 * newest first, loaded as it scrolls: search, open, download, and revoke
 * or restore, and issue one by hand to any learner on the course. Hidden
 * from staff who may not see them. `bare` leaves out its card and its
 * heading, for a place that already names it (Extras' closed row).
 */
export function CourseCertificatesSection({
  courseId,
  bare = false,
}: {
  courseId: string;
  bare?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const list = useCourseCertificates(courseId, search);
  const editor = useCourseEditor(courseId);
  const revoke = useRevokeCertificate();
  const restore = useRestoreCertificate();
  const [revoking, setRevoking] = useState<StaffCertificate | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);
  useBesidePanel(issuing);
  const issue = useIssueCertificate(courseId);
  const closeIssue = () => {
    setIssuing(false);
    // A failure seen is done with; one still to come is kept for next time.
    if (!issue.isPending) issue.reset();
  };
  const [frame, setFrame] = useState<Element | null>(null);
  const findFrame = useCallback(
    (section: HTMLElement | null) =>
      setFrame(section?.closest(".courses-main-frame") ?? null),
    [],
  );
  /** Certificates whose PDF is being drawn for download. */
  const [downloading, setDownloading] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [issuedNote, setIssuedNote] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  if (list.error?.status === 403) return null;

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const issuedCount = list.data?.pages[0]?.issuedCount ?? 0;

  return (
    <section
      ref={findFrame}
      className={
        bare
          ? "flex flex-col pt-1 pb-3"
          : "flex flex-col rounded-[14px] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-(--surface) p-5 pb-6 shadow-(--card-shadow)"
      }
      aria-labelledby={bare ? undefined : "course-certificates-title"}
      aria-label={bare ? "Issued certificates" : undefined}
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          {bare ? null : (
            <h3
              id="course-certificates-title"
              className="m-0 mb-1 text-[calc(1.05rem*var(--le-scale,1))] font-bold text-(--text)"
            >
              Issued certificates
            </h3>
          )}
          <p className="m-0 text-[calc(0.83rem*var(--le-scale,1))] text-(--muted)">
            {issuedCount === 1
              ? "1 learner holds this course's certificate."
              : `${issuedCount} learners hold this course's certificate.`}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {/* On a phone the search takes its own line, above the button. */}
          <label className="relative min-w-0 flex-1 max-sm:basis-full sm:w-72 sm:flex-none">
            <span className="sr-only">Search certificates</span>
            <MagnifyingGlass
              size={16}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(--muted)"
              aria-hidden="true"
            />
            <input
              className={`${certificateInputClass} h-10 pl-9 text-sm max-sm:h-11`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, email or certificate ID"
              type="search"
            />
          </label>
          <Button
            className="h-10 shrink-0 rounded-lg px-3.5 text-sm whitespace-nowrap max-sm:h-11"
            onClick={() => {
              setIssuedNote(null);
              setIssuing(true);
            }}
          >
            <Plus size={15} weight="bold" aria-hidden="true" />
            Issue certificate
          </Button>
        </div>
      </div>

      {issuedNote ? (
        <p
          className="m-0 mb-3 text-[calc(0.82rem*var(--le-scale,1))] text-emerald-500"
          role="status"
        >
          {issuedNote}
        </p>
      ) : null}

      {rowError ? (
        <p
          className="m-0 mb-3 text-[calc(0.82rem*var(--le-scale,1))] text-rose-500"
          role="alert"
        >
          {rowError}
        </p>
      ) : null}

      {list.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((key) => (
            <span
              key={key}
              className="h-12 animate-pulse rounded-xl bg-(--surface-strong)"
            />
          ))}
        </div>
      ) : list.error ? (
        <p className="m-0 text-sm text-(--muted)">
          We couldn&apos;t load the certificates.{" "}
          <button
            type="button"
            onClick={() => void list.refetch()}
            className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--accent-ink,var(--accent)) hover:underline"
          >
            Try again
          </button>
        </p>
      ) : items.length === 0 ? (
        <p className="m-0 rounded-xl bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] px-4 py-6 text-center text-sm text-(--muted)">
          {search
            ? "No certificate matches."
            : "No certificates yet. Learners get theirs once they finish the course's share, or issue one by hand."}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-[calc(0.92rem*var(--le-scale,1))] font-semibold text-(--text)">
                  {item.recipientName}
                  {item.learner && item.learner.name !== item.recipientName ? (
                    <span className="font-normal text-(--muted)">
                      {" "}
                      · {item.learner.name}
                    </span>
                  ) : null}
                </p>
                <p className="m-0 truncate text-[calc(0.78rem*var(--le-scale,1))] text-(--muted)">
                  {item.learner?.email ?? "Account deleted"} ·{" "}
                  {formatCertificateDate(item.issuedOn)} ·{" "}
                  <Link
                    to={certificatePath(item.code)}
                    className="font-mono text-(--text-secondary) hover:underline max-sm:flex max-sm:min-h-11 max-sm:items-center"
                  >
                    {item.displayCode}
                  </Link>
                </p>
              </div>
              {item.status === "revoked" ? (
                <span
                  className="rounded-full bg-rose-500/12 px-2.5 py-0.5 text-[calc(0.72rem*var(--le-scale,1))] font-semibold text-rose-500"
                  title={item.revokeReason ?? undefined}
                >
                  Revoked
                </span>
              ) : null}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Download ${item.recipientName}'s certificate`}
                  title={
                    downloading.has(item.id)
                      ? "Preparing the PDF…"
                      : "Download PDF"
                  }
                  aria-busy={downloading.has(item.id)}
                  disabled={downloading.has(item.id)}
                  onClick={() => {
                    setRowError(null);
                    setDownloading((current) => new Set(current).add(item.id));
                    void downloadCertificatePdf({
                      code: item.code,
                      courseTitle: editor.data?.course.title ?? "Course",
                      recipientName: item.recipientName,
                    })
                      .catch((error: unknown) =>
                        setRowError(
                          error instanceof Error
                            ? error.message
                            : "The download failed.",
                        ),
                      )
                      .finally(() =>
                        setDownloading((current) => {
                          const next = new Set(current);
                          next.delete(item.id);
                          return next;
                        }),
                      );
                  }}
                >
                  {downloading.has(item.id) ? (
                    <LoadingSpinnerIcon size={17} />
                  ) : (
                    <DownloadSimple size={17} />
                  )}
                </button>
                {item.status === "active" ? (
                  <button
                    type="button"
                    className={`${iconButtonClass} hover:text-rose-500`}
                    aria-label={`Revoke ${item.recipientName}'s certificate`}
                    title="Revoke"
                    onClick={() => {
                      revoke.reset();
                      setRevoking(item);
                    }}
                  >
                    <Prohibit size={17} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={iconButtonClass}
                    aria-label={`Restore ${item.recipientName}'s certificate`}
                    title="Restore"
                    disabled={restore.isPending}
                    onClick={() => {
                      setRowError(null);
                      restore.mutate(
                        { certificateId: item.id },
                        {
                          onError: (error) => setRowError(error.message),
                        },
                      );
                    }}
                  >
                    <ArrowCounterClockwise size={17} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <InfiniteListEnd
        hasNextPage={Boolean(list.hasNextPage)}
        isFetchingNextPage={list.isFetchingNextPage}
        fetchNextPage={() => void list.fetchNextPage()}
        label="certificates"
      />

      {/* Drawn beside the editor's page, not inside the closed row. */}
      {frame
        ? createPortal(
            <SidePanel
              itemId={issuing ? "new" : null}
              onClose={closeIssue}
              onReopen={() => setIssuing(true)}
              noun="certificate"
              storageKey="veolms-certificate-panel-width"
              wideList
            >
              <CloseOnBack open={issuing} onDismiss={closeIssue} />
              <IssueCertificateForm
                courseId={courseId}
                issue={issue}
                onIssued={(name) =>
                  setIssuedNote(
                    `Issued ${name}'s certificate. They are emailed the PDF.`,
                  )
                }
              />
            </SidePanel>,
            frame,
          )
        : null}

      <RevokeCertificateDialog
        certificate={revoking}
        pending={revoke.isPending}
        error={revoke.error?.message ?? null}
        onCancel={() => setRevoking(null)}
        onRevoke={(reason) => {
          if (!revoking) return;
          // The list shows it revoked at once; put back with a note if the
          // server refuses.
          setRevoking(null);
          setRowError(null);
          revoke.mutate(
            { certificateId: revoking.id, reason },
            { onError: (error) => setRowError(error.message) },
          );
        }}
      />
    </section>
  );
}

/**
 * The editor allows no address for the panel, so Back closes it as it does a
 * pop-up. Where the panel lies over the page, it sees to that itself.
 */
function CloseOnBack({
  open,
  onDismiss,
}: {
  open: boolean;
  onDismiss: () => void;
}) {
  const { variant } = useSidePanel();
  useBackDismiss({ open: open && variant === "desktop", onDismiss });
  return null;
}
