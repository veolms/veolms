import type { ReactNode } from "react";
import {
  CHECKING_TEXT,
  DIFFERENT_TEXT,
  EARLIER_PASSED_TEXT,
  keptWords,
} from "./serverCheck";
import type { SubmitOutcome } from "./useSubmitWithRetry";

/** The lab's word on a submit: what the server recorded, never the local run. */
export function SubmitVerdict({ outcome }: { outcome: SubmitOutcome }) {
  const heading = (text: string, good: boolean | null, detail: ReactNode) => (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-3">
      <h3
        className={`text-lg font-bold ${good === null ? "text-(--text)" : good ? "text-(--code-pass)" : "text-(--code-fail)"}`}
      >
        {text}
      </h3>
      {detail ? (
        <span className="text-sm text-(--text-secondary)">{detail}</span>
      ) : null}
    </div>
  );
  // The big tests are not in the list below: name the ones that failed.
  const big =
    outcome.kind === "failed" || outcome.kind === "different"
      ? outcome.big?.map((test) => (
          <p key={test.name} className="px-4 pt-1 text-sm text-(--text)">
            <b>Failed: {test.name}.</b>{" "}
            {test.message ?? "Too slow on a big input."}
          </p>
        ))
      : null;
  if (outcome.kind === "passed" || outcome.kind === "failed") {
    const { passedCount, totalCount } = outcome.response;
    if (outcome.kind === "passed" && totalCount === 0)
      return heading("Done", true, "Marked as done.");
    return (
      <>
        {heading(
          outcome.kind === "passed" ? "Accepted" : "Wrong Answer",
          outcome.kind === "passed",
          `${passedCount} / ${totalCount} passed`,
        )}
        {big}
      </>
    );
  }
  if (outcome.kind === "checking")
    return heading(
      CHECKING_TEXT,
      null,
      `${outcome.passedCount} / ${outcome.totalCount} passed`,
    );
  if (outcome.kind === "different") {
    const { passedCount, totalCount } = outcome.response;
    return (
      <>
        {heading(
          "Wrong Answer",
          false,
          `${passedCount} / ${totalCount} passed`,
        )}
        <p className="px-4 pt-1 text-sm text-(--text-secondary)">
          {DIFFERENT_TEXT}
        </p>
        {big}
      </>
    );
  }
  if (outcome.kind === "saving") {
    return (
      <div className="px-4 pt-3 text-sm text-(--text)">
        <p className="font-semibold">{keptWords(outcome).title}</p>
        <p className="mt-0.5 text-(--text-secondary)">
          {keptWords(outcome).text}
        </p>
      </div>
    );
  }
  if (outcome.kind === "earlierPassed")
    return (
      <p className="px-4 pt-3 text-sm font-semibold text-(--text)">
        {EARLIER_PASSED_TEXT}
      </p>
    );
  if (outcome.kind === "updated") {
    return (
      <p className="px-4 pt-3 text-sm text-(--text)">
        This lab was just updated. Open the full lab to get the new tests; your
        code is kept.
      </p>
    );
  }
  return (
    <p className="px-4 pt-3 text-sm text-(--code-fail)">{outcome.message}</p>
  );
}
