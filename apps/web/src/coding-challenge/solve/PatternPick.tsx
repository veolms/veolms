import {
  CHALLENGE_ERROR_CODES,
  patternPickRequestSchema,
  type ChallengeMeResponse,
  type ChallengePickRequiredDetails,
} from "@veolms/contracts";
import type { FormEvent } from "react";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { useSessionStorageState } from "../../learning/useSessionStorageState";
import { clearSessionCache } from "../../lib/session-cache";
import { cn } from "../../lib/utils";
import { useDeviceAccount } from "../../coding-practice/learner/useDeviceKey";
import {
  getChallengeError,
  useLockPatternPick,
} from "../../services/coding-challenge";
import {
  challengeIcon,
  Glyph,
  HUE_CLASS,
  patternHue,
} from "../shared/ChallengeIcon";

const MIN = patternPickRequestSchema.shape.reason.minLength!;
const MAX = patternPickRequestSchema.shape.reason.maxLength!;

const NO_PICK = { choice: "", reason: "" };
const isPickDraft = (value: unknown): value is typeof NO_PICK =>
  typeof (value as typeof NO_PICK | null)?.choice === "string" &&
  typeof (value as typeof NO_PICK | null)?.reason === "string";

/**
 * In the code's place while a problem hides its pattern: the learner names
 * the pattern and says why. Nothing here says which one is right.
 */
export function PatternPick({
  details,
  tiles,
  assignmentId,
  opening,
  openError,
  onOpen,
}: {
  details: ChallengePickRequiredDetails;
  /** For each pattern's own icon. */
  tiles: ChallengeMeResponse["patterns"]["tiles"] | undefined;
  assignmentId: string;
  /** The lab is being asked for again. */
  opening: boolean;
  /** Why the last ask for it failed. */
  openError: string | null;
  /** Asks for the lab again. */
  onOpen: () => void;
}) {
  // Kept for the tab, per account: Back or a reload keeps the typed words.
  const userId = useDeviceAccount();
  const draftKey = `veolms:pattern-pick:${userId}:${assignmentId}`;
  const [{ choice, reason }, setDraft] = useSessionStorageState(
    draftKey,
    NO_PICK,
    isPickDraft,
  );
  const lock = useLockPatternPick(assignmentId);
  const length = reason.trim().length;
  const picked = details.options.some((option) => option.key === choice);
  const busy = lock.isPending;
  const ready = picked && length >= MIN;
  const refused = lock.error ? getChallengeError(lock.error) : null;
  // Nothing left to lock: only the lab is still to come.
  const saved =
    lock.isSuccess || refused?.code === CHALLENGE_ERROR_CODES.pickLocked;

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

  const frame =
    "mx-auto grid w-full max-w-170 content-start gap-3.5 px-9 py-8.5 @max-[47.5rem]:px-4 @max-[47.5rem]:py-5.5";
  const title =
    "text-[1.625rem] leading-tight font-bold tracking-[-0.025em] @max-[47.5rem]:text-[1.375rem]";

  if (saved)
    return (
      <div className={`${frame} justify-items-start`}>
        <h2 role="status" className={title}>
          Your pick is saved
        </h2>
        {openError && !opening ? (
          <p role="alert" className="text-sm text-(--code-fail)">
            {openError}
          </p>
        ) : null}
        <Button
          className="h-11! font-bold!"
          disabled={opening}
          onClick={onOpen}
        >
          {opening ? <LoadingSpinnerIcon size={16} /> : null}
          {opening ? "Opening the editor…" : "Try again"}
        </Button>
      </div>
    );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form onSubmit={submit} className={frame}>
        <h2 id="pattern-pick-title" className={title}>
          Which pattern fits?
        </h2>
        <p className="-mt-2 text-base text-(--text-secondary)">
          Read the problem, then pick one. The editor opens after that.
        </p>
        <div
          role="radiogroup"
          aria-labelledby="pattern-pick-title"
          className="my-2 grid grid-cols-2 gap-3 @max-[47.5rem]:grid-cols-1 @max-[47.5rem]:gap-2.25"
        >
          {details.options.map((option) => {
            const at =
              tiles?.findIndex((tile) => tile.key === option.key) ?? -1;
            return (
              <label
                key={option.key}
                className={cn(
                  "relative flex min-h-18 cursor-pointer items-center gap-3.5 rounded-[14px] bg-(--surface) px-4.5 py-2 text-base font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent) @max-[47.5rem]:min-h-14",
                  option.key === choice
                    ? "bg-(--selected) ring-2 ring-(--accent)"
                    : "ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_5%,var(--surface))]",
                )}
              >
                <input
                  type="radio"
                  name="pattern"
                  value={option.key}
                  checked={option.key === choice}
                  onChange={() =>
                    setDraft((draft) => ({ ...draft, choice: option.key }))
                  }
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
                <Glyph
                  icon={challengeIcon(tiles?.[at]?.icon)}
                  className={`size-6.5 shrink-0 ${HUE_CLASS[patternHue(Math.max(0, at))]}`}
                />
                <span className="min-w-0 break-words">{option.name}</span>
              </label>
            );
          })}
        </div>
        <label htmlFor="pattern-reason" className="text-base font-semibold">
          Why do you think so?
        </label>
        <textarea
          id="pattern-reason"
          aria-describedby="pattern-reason-rule"
          rows={3}
          maxLength={MAX}
          value={reason}
          onChange={(event) => {
            const reason = event.target.value;
            setDraft((draft) => ({ ...draft, reason }));
          }}
          placeholder="One sentence is enough"
          className="block w-full resize-y rounded-xl border-0 bg-(--surface) px-3.75 py-3.25 text-base! leading-relaxed! text-(--text) ring-1 ring-[color-mix(in_srgb,var(--text)_16%,transparent)] outline-none ring-inset placeholder:text-(--soft) focus-visible:ring-2 focus-visible:ring-(--accent)"
        />
        {/* On a phone the button is last: the dock covers what is under it. */}
        <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-3 @max-[47.5rem]:flex-col-reverse @max-[47.5rem]:items-stretch">
          <Button
            type="submit"
            className="h-11.5! px-5! text-base! font-bold! @max-[47.5rem]:w-full"
            disabled={!ready || busy}
          >
            {busy ? <LoadingSpinnerIcon size={16} /> : null}
            Lock my pick
          </Button>
          <p id="pattern-reason-rule" className="text-sm text-(--soft)">
            {length > 0 && length < MIN
              ? `Say a little more: ${MIN - length} more ${MIN - length === 1 ? "letter" : "letters"}.`
              : "You can't change it after. A wrong pick costs nothing."}
          </p>
        </div>
        {refused && !busy ? (
          <p role="alert" className="text-sm text-(--code-fail)">
            {refused.message} Your reason is still here.
          </p>
        ) : null}
      </form>
    </div>
  );
}
