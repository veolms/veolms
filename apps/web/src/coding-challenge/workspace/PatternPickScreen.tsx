import type { FormEvent } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  CHALLENGE_ERROR_CODES,
  patternPickRequestSchema,
  type ChallengeDayKind,
  type ChallengePickRequiredDetails,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ElevatedCard } from "../../components/ElevatedCard";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { PageBackButton } from "../../components/PageBackButton";
import {
  CODE_TONES,
  FOCUS_RING,
  HAIRLINE,
} from "../../coding-practice/shared/ui";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { useSessionStorageState } from "../../learning/useSessionStorageState";
import { clearSessionCache } from "../../lib/session-cache";
import { useCurrentUser } from "../../services/auth";
import {
  getChallengeError,
  useLockPatternPick,
} from "../../services/coding-challenge";

const MIN = patternPickRequestSchema.shape.reason.minLength!;
const MAX = patternPickRequestSchema.shape.reason.maxLength!;
const STEPS = ["Spot the pattern", "Solve"];

const NO_PICK = { choice: "", reason: "" };
const isPickDraft = (value: unknown): value is typeof NO_PICK =>
  typeof (value as typeof NO_PICK | null)?.choice === "string" &&
  typeof (value as typeof NO_PICK | null)?.reason === "string";

/**
 * A problem that hides its pattern, before its editor opens: the learner
 * names the pattern and says why. Nothing here says which one is right.
 */
export function PatternPickScreen({
  details,
  dayKind,
  assignmentId,
  opening,
  openError,
  onBack,
  onOpen,
}: {
  details: ChallengePickRequiredDetails;
  dayKind: ChallengeDayKind | null;
  assignmentId: string;
  /** The lab is being asked for again. */
  opening: boolean;
  /** Why the last ask for it failed. */
  openError: string | null;
  onBack: () => void;
  /** Asks for the lab again. */
  onOpen: () => void;
}) {
  // Kept for the tab, per account: Back or a reload keeps the typed words.
  const userId = useCurrentUser().data?.id;
  const draftKey = `veolms:pattern-pick:${userId}:${assignmentId}`;
  const [{ choice, reason }, setDraft] = useSessionStorageState(
    draftKey,
    NO_PICK,
    isPickDraft,
  );
  const lock = useLockPatternPick(assignmentId);
  const length = reason.trim().length;
  const picked = details.options.find((option) => option.key === choice);
  const busy = lock.isPending;
  const ready = Boolean(picked) && length >= MIN;
  const refused = lock.error ? getChallengeError(lock.error) : null;
  // Nothing left to lock: only the lab is still to come.
  const saved =
    lock.isSuccess || refused?.code === CHALLENGE_ERROR_CODES.pickLocked;

  const current = saved ? 1 : 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    lock.mutate(
      { patternKey: choice, reason: reason.trim() },
      {
        onSuccess: () => clearSessionCache(draftKey),
        onError: (error) => {
          // Locked already, perhaps by a send whose answer was lost.
          if (
            getChallengeError(error).code !== CHALLENGE_ERROR_CODES.pickLocked
          )
            return;
          clearSessionCache(draftKey);
          onOpen();
        },
      },
    );
  };

  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto px-4 py-4 text-(--text) sm:px-6 sm:py-8 ${CODE_TONES}`}
    >
      <div className="mx-auto grid w-full max-w-240 gap-5">
        <header className="flex items-start gap-3">
          <PageBackButton onClick={onBack} />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-[-0.02em] text-balance sm:text-3xl">
              {details.day ? `Day ${details.day} · ` : ""}
              {dayKind === "review" ? "Mixed review" : "Pattern hidden"}
            </h1>
            {saved ? null : (
              <p className="mt-1 text-sm text-(--text-secondary)">
                First decide which pattern fits, then solve.
              </p>
            )}
          </div>
        </header>

        <ol
          aria-label="Steps"
          className="m-0 flex list-none flex-wrap items-center gap-x-3 gap-y-2 p-0 text-sm font-semibold text-(--muted)"
        >
          {STEPS.map((step, index) => (
            <li
              key={step}
              aria-current={index === current ? "step" : undefined}
              className={`flex items-center gap-2.5 ${index === current ? "font-bold text-(--text)" : ""}`}
            >
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className="h-px w-4 bg-[color-mix(in_srgb,var(--text)_22%,transparent)] sm:w-9"
                />
              ) : null}
              <span
                className={`grid size-7 place-items-center rounded-full ${
                  index === current
                    ? "bg-(--button-primary) text-(--on-button-primary)"
                    : "border border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                }`}
              >
                {index + 1}
              </span>
              <span className={index === current ? "" : "max-sm:sr-only"}>
                {step}
              </span>
            </li>
          ))}
        </ol>

        {saved ? (
          <ElevatedCard
            padded
            className="grid justify-items-start gap-3 sm:p-8"
          >
            <h2 role="status" className="text-xl font-bold">
              Your pick is saved.
            </h2>
            {openError && !opening ? (
              <p role="alert" className="text-sm text-(--code-fail)">
                {openError}
              </p>
            ) : null}
            <Button className="h-11!" disabled={opening} onClick={onOpen}>
              {opening ? <LoadingSpinnerIcon size={16} /> : null}
              {opening ? "Opening the editor…" : "Try again"}
            </Button>
          </ElevatedCard>
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <section
              aria-label="The problem"
              className="rounded-2xl bg-(--surface) px-5 py-4"
            >
              <h2 className="text-lg font-bold text-balance">
                {details.title}
              </h2>
              <div className="mt-2 text-[0.9375rem]">
                <PracticeMarkdown text={details.statement} label="Problem" />
              </div>
            </section>

            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-2.5 p-0 text-base font-bold">
                Which pattern fits?
              </legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {details.options.map((option) => (
                  <label
                    key={option.key}
                    className={`flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm ${
                      option.key === choice
                        ? "border-(--text) bg-[color-mix(in_srgb,var(--text)_9%,transparent)] font-bold"
                        : `bg-(--surface) font-semibold text-(--text-secondary) hover:bg-(--hover) ${HAIRLINE}`
                    }`}
                  >
                    <input
                      type="radio"
                      name="pattern"
                      value={option.key}
                      checked={option.key === choice}
                      onChange={() =>
                        setDraft((draft) => ({ ...draft, choice: option.key }))
                      }
                      className={`size-4 shrink-0 accent-(--button-primary) ${FOCUS_RING}`}
                    />
                    <span className="min-w-0 break-words">{option.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <ElevatedCard padded className="grid gap-4 sm:p-8">
              <div>
                <label
                  htmlFor="pattern-reason"
                  className="block text-xl font-bold tracking-[-0.02em] text-balance sm:text-2xl"
                >
                  Why this one? Say it in your own words.
                </label>
                <p
                  id="pattern-reason-rule"
                  className="mt-1.5 text-sm text-(--text-secondary)"
                >
                  A sentence or two, {MIN} to {MAX} characters. Plain words are
                  fine.
                </p>
              </div>
              <div
                className={`rounded-xl border bg-(--canvas) focus-within:border-(--text) ${HAIRLINE}`}
              >
                {picked ? (
                  <p className="px-4 pt-3 text-base text-(--text-secondary)">
                    I picked <b className="text-(--text)">{picked.name}</b>{" "}
                    because
                  </p>
                ) : null}
                <textarea
                  id="pattern-reason"
                  aria-describedby="pattern-reason-rule pattern-reason-count"
                  rows={4}
                  maxLength={MAX}
                  value={reason}
                  onChange={(event) => {
                    const reason = event.target.value;
                    setDraft((draft) => ({ ...draft, reason }));
                  }}
                  placeholder="What in the problem told you so…"
                  className="block w-full resize-y border-0 bg-transparent px-4 py-3 text-base! leading-relaxed! text-(--text) outline-none placeholder:text-(--muted)"
                />
                <div
                  id="pattern-reason-count"
                  className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-4 py-2.5 text-sm text-(--muted) ${HAIRLINE}`}
                >
                  {length >= MIN ? (
                    <span className="flex items-center gap-1.5 text-(--code-pass)">
                      <Check size={14} weight="bold" aria-hidden="true" />
                      Long enough to lock in
                    </span>
                  ) : (
                    <span>
                      {MIN - length} more{" "}
                      {MIN - length === 1 ? "character" : "characters"} to go
                    </span>
                  )}
                  <span className="tabular-nums">
                    {length} of {MAX}
                  </span>
                </div>
              </div>
              {/* Said once, when the minimum is reached, not at every key. */}
              <p className="sr-only" role="status">
                {length >= MIN ? "Long enough to lock in." : ""}
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <Button
                  type="submit"
                  className="h-11! text-base! max-sm:w-full"
                  disabled={!ready || busy}
                >
                  {busy ? <LoadingSpinnerIcon size={16} /> : null}
                  {refused ? "Try again" : "Lock in and solve"}
                </Button>
                <p className="text-sm text-(--text-secondary)">
                  {picked ? "" : "Pick a pattern above. "}
                  You can&apos;t change your pick after this. The editor opens
                  next.
                </p>
              </div>
              {refused && !busy ? (
                <p role="alert" className="text-sm text-(--code-fail)">
                  {refused.message} Your reason is still here.
                </p>
              ) : null}
            </ElevatedCard>
          </form>
        )}
      </div>
    </div>
  );
}
