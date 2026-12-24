import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { Link } from "react-router";
import { practicePath } from "../../coding-practice/lab/practicePaths";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import type { LabChallenge } from "./challengeSlots";

const CELL =
  "flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-1.5 text-center text-sm font-semibold";

/** Part 1 "Make it work" and Part 2 "Make it fast": one problem, two labs. */
export function PartSwitch({
  challenge,
  courseSlug,
  passed,
  linkState,
}: {
  challenge: LabChallenge;
  courseSlug: string;
  /** The lab on screen is passed. */
  passed: boolean;
  linkState: unknown;
}) {
  const { item, partOne, partTwo } = challenge;
  const here = { assignmentId: item.assignmentId, open: true, passed };
  const parts = [
    { ...(partOne ?? here), name: "Make it work" },
    { ...(partOne ? here : partTwo!), name: "Make it fast" },
  ];
  return (
    <nav aria-label="Parts of this problem" className="grid gap-1.5">
      <ul className="m-0 grid list-none grid-cols-2 gap-1 rounded-xl bg-[color-mix(in_srgb,var(--text)_5%,transparent)] p-1">
        {parts.map((part, index) => {
          const current = part.assignmentId === item.assignmentId;
          const content = (
            <>
              {part.passed ? (
                <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-(--found) text-(--on-found)">
                  <Check size={11} weight="bold" aria-label="Passed" />
                </span>
              ) : part.open ? null : (
                <LockSimple size={14} weight="bold" aria-label="Locked" />
              )}
              <span>
                <b className="font-bold">Part {index + 1}</b>{" "}
                <span className="whitespace-nowrap">· {part.name}</span>
              </span>
            </>
          );
          return (
            <li key={part.assignmentId} className="grid">
              {current ? (
                <span
                  aria-current="page"
                  className={`${CELL} flex-wrap bg-[color-mix(in_srgb,var(--text)_12%,transparent)] text-(--text) ring-1 ring-[color-mix(in_srgb,var(--text)_30%,transparent)] ring-inset`}
                >
                  {content}
                </span>
              ) : part.open ? (
                <Link
                  to={practicePath(courseSlug, part.assignmentId)}
                  replace
                  state={linkState}
                  className={`${CELL} flex-wrap text-(--text-secondary) no-underline hover:bg-(--hover) hover:text-(--text) ${FOCUS_RING}`}
                >
                  {content}
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className={`${CELL} flex-wrap text-(--muted)`}
                >
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {parts[1]!.open ? null : (
        <p className="text-sm text-(--muted)">
          Part 2 opens when Part 1 passes.
        </p>
      )}
    </nav>
  );
}
