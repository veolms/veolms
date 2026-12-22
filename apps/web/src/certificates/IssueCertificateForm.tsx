import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { useEffect, useState } from "react";

import { Button } from "../components/Button";
import { SidePanelHeader } from "../components/SidePanel";
import {
  useCertificateCandidates,
  useIssueCertificate,
} from "../services/certificates";
import { certificateInputClass } from "./certificateUi";

/** The most learners the search answers with at once. */
const SHOWN = 30;

/**
 * In a side panel: issues a course's certificate to a learner by hand, whatever their
 * progress: search the course's learners, see how far each one is, issue.
 * The certificate carries the learner's profile name, and they are
 * notified and emailed as when they earn it.
 */
export function IssueCertificateForm({
  courseId,
  onIssued,
}: {
  courseId: string;
  onIssued: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const candidates = useCertificateCandidates(courseId, search);
  const issue = useIssueCertificate(courseId);
  const [issuingId, setIssuingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const items = candidates.data?.items ?? [];

  return (
    <>
      <SidePanelHeader title="Issue a certificate" />
      <div className="shrink-0 px-5 pt-5 pb-3">
        <p className="m-0 mb-4 text-[0.82rem] text-(--muted)">
          To any learner on this course, whatever their progress. It carries
          their profile name, and they are emailed the PDF.
        </p>
        <label className="relative block">
          <span className="sr-only">Search learners</span>
          <MagnifyingGlass
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(--muted)"
            aria-hidden="true"
          />
          <input
            className={`${certificateInputClass} h-10 pl-9 text-sm`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Learner's name or email"
            type="search"
            autoFocus
          />
        </label>
        {error ? (
          <p className="m-0 mt-2 text-[0.82rem] text-rose-500" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
        {candidates.isPending ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((key) => (
              <span
                key={key}
                className="h-14 animate-pulse rounded-xl bg-(--surface-strong)"
              />
            ))}
          </div>
        ) : candidates.error ? (
          <p className="m-0 text-sm text-(--muted)">
            We couldn&apos;t load the learners.{" "}
            <button
              type="button"
              onClick={() => void candidates.refetch()}
              className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Try again
            </button>
          </p>
        ) : items.length === 0 ? (
          <p className="m-0 rounded-xl bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] px-4 py-6 text-center text-sm text-(--muted)">
            {search
              ? "No learner on this course matches."
              : "No learners on this course yet."}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
            {items.map((item) => {
              const percent = Math.round(item.progressPercent);
              const busy = issuingId === item.userId;
              return (
                <li key={item.userId} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate text-[0.92rem] font-semibold text-(--text)">
                      {item.name}
                    </p>
                    <p className="m-0 truncate text-[0.78rem] text-(--muted)">
                      {item.email ?? "No email"}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span
                        className="h-1.5 w-24 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                        aria-hidden="true"
                      >
                        <span
                          className="block h-full rounded-full bg-(--accent)"
                          style={{ width: `${percent}%` }}
                        />
                      </span>
                      <span className="text-[0.74rem] font-semibold text-(--text-secondary)">
                        {percent}% done
                      </span>
                    </div>
                    {item.nameProblem && !item.hasCertificate ? (
                      <p className="m-0 mt-1 text-[0.76rem] text-rose-500">
                        {item.nameProblem}
                      </p>
                    ) : null}
                  </div>
                  {item.hasCertificate ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[0.74rem] font-semibold text-emerald-500">
                      <CheckCircle size={14} weight="fill" aria-hidden="true" />
                      Issued
                    </span>
                  ) : (
                    <Button
                      className="h-9 shrink-0 rounded-lg px-3.5 text-sm"
                      disabled={Boolean(item.nameProblem) || issuingId !== null}
                      aria-label={`Issue ${item.name}'s certificate`}
                      onClick={() => {
                        setError(null);
                        setIssuingId(item.userId);
                        issue.mutate(
                          { userId: item.userId },
                          {
                            onSuccess: (certificate) =>
                              onIssued(certificate.recipientName),
                            onError: (failure) => setError(failure.message),
                            onSettled: () => setIssuingId(null),
                          },
                        );
                      }}
                    >
                      {busy ? "Issuing…" : "Issue"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {items.length >= SHOWN ? (
          <p className="m-0 mt-3 text-center text-[0.78rem] text-(--muted)">
            Showing the first {SHOWN}. Search to find someone else.
          </p>
        ) : null}
      </div>
    </>
  );
}
