import type { CodingLesson } from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { SignpostIcon as Signpost } from "@phosphor-icons/react/Signpost";
import { Fragment, type ReactNode } from "react";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { readOpenedHints } from "../../coding-practice/learner/deviceStore";
import { useDeviceKey } from "../../coding-practice/learner/useDeviceKey";
import { hintIsOpen } from "../../coding-practice/learner/hints";
import {
  CHECKING_TEXT,
  COULD_NOT_CHECK_TEXT,
  DIFFERENT_TEXT,
} from "../../coding-practice/learner/serverCheck";
import { TestcasePanel } from "../../coding-practice/learner/TestcasePanel";
import {
  failureWords,
  LineLink,
  ProblemNotice,
  STATUS_TEXT,
  StatusIcon,
} from "../../coding-practice/learner/TestResults";
import { isOwnCase } from "../../coding-practice/learner/TestResultView";
import type { useWorkspace } from "../../coding-practice/learner/useWorkspace";
import { FOCUS_RING, MONO } from "../../coding-practice/shared/ui";
import type { TestRow } from "../../coding-practice/runner/runner";
import { cn } from "../../lib/utils";
import { plural, triesLeft } from "../shared/challenge";

export type Work = ReturnType<typeof useWorkspace>;

const LINE = "text-[0.9375rem] text-(--text-secondary)";
const LINK = `cursor-pointer rounded border-0 bg-transparent p-0 text-sm! font-semibold! text-(--text-secondary) underline underline-offset-2 hover:text-(--text) ${FOCUS_RING}`;

/** What a run or a submit got, in one place. */
export function ResultArea({
  work,
  lesson,
  solved,
  onHelp,
}: {
  work: Work;
  lesson: CodingLesson;
  /** The solved box, while there is nothing newer to show. */
  solved: ReactNode;
  onHelp: () => void;
}) {
  const { resultsTab, report, running, submitResult, ran } = work;
  if (resultsTab === "testcase")
    return (
      <div className="-mx-3 -my-1">
        <TestcasePanel
          drafts={work.caseDrafts}
          parameters={work.parameters}
          onChange={work.setCaseDrafts}
        />
      </div>
    );
  // A lab without tests has no other place to say it is done.
  if (resultsTab === "console" && (work.withTests || !solved))
    return work.consoleLines.length === 0 ? (
      <p className={LINE}>What your code prints appears here.</p>
    ) : (
      <ol className={`${MONO} m-0 grid list-none gap-1 p-0 text-[0.8125rem]`}>
        {work.consoleLines.map((line, index) => (
          <li
            key={index}
            className={cn(
              "leading-relaxed break-words whitespace-pre-wrap",
              line.level === "error"
                ? "text-(--code-fail)"
                : line.level === "warn"
                  ? "text-(--code-warn)"
                  : "text-(--text)",
            )}
          >
            {line.text}
          </li>
        ))}
      </ol>
    );
  if (solved) return solved;
  if (!report && !running) return <Idle work={work} lesson={lesson} />;
  if (running)
    return (
      <>
        <Heading>
          <LoadingSpinnerIcon size={18} />
          {running === "run" ? "Running the examples…" : "Running all tests…"}
        </Heading>
        <TestList tests={report?.tests ?? []} />
      </>
    );
  if (!report) return null;
  const submitted = ran === "submit" && submitResult ? submitResult : null;
  if (
    submitted?.serverState === "sending" ||
    submitted?.serverState === "checking"
  ) {
    // The bar above says why it could not be sent, so nothing is being checked.
    if (["saving", "updated", "error"].includes(work.outcome?.kind ?? ""))
      return <TestList tests={report.tests} />;
    return (
      <>
        <Heading>
          <LoadingSpinnerIcon size={18} />
          {CHECKING_TEXT}
        </Heading>
        <p className={`${LINE} mt-1`}>
          Good so far. We run every test on our side too before it counts.
        </p>
      </>
    );
  }
  if (submitted?.serverState === "error")
    return <p className={LINE}>{COULD_NOT_CHECK_TEXT}</p>;
  return (
    <Outcome work={work} lesson={lesson} tests={report.tests} onHelp={onHelp} />
  );
}

const Heading = ({
  tone = "",
  children,
}: {
  tone?: string;
  children: ReactNode;
}) => (
  <h3 className={cn("flex items-center gap-2.5 text-lg font-bold", tone)}>
    {children}
  </h3>
);

function Idle({ work, lesson }: { work: Work; lesson: CodingLesson }) {
  const { tests, entry } = lesson.exercise;
  if (!work.withTests)
    return <p className={LINE}>Run your code to see what it prints.</p>;
  const all =
    (tests.format === "cases" ? tests.cases : tests.tests).length +
    work.serverCases.length;
  const examples =
    tests.format === "cases"
      ? tests.cases
          .filter((test) => !test.hidden)
          .map((test) => ({
            id: test.id,
            text: callText(entry.name, test.args),
          }))
      : tests.tests
          .filter((test) => !test.hidden)
          .map((test) => ({ id: test.id, text: test.name }));
  return (
    <>
      <p className={LINE}>
        {examples.length > 0
          ? `Run tries the ${examples.length === 1 ? "example" : `${examples.length} examples`} below. `
          : ""}
        {all === 1 ? "Submit runs the test." : `Submit runs all ${all} tests.`}
      </p>
      <ul className="m-0 mt-2.5 grid list-none gap-2.25 p-0 text-(--text-secondary)">
        {examples.map((example) => (
          <li
            key={example.id}
            className={cn(
              "max-h-24 overflow-auto [scrollbar-width:thin]",
              tests.format === "cases"
                ? `${MONO} text-[0.84375rem]`
                : "text-[0.9375rem]",
            )}
          >
            <Breaking text={example.text} />
          </li>
        ))}
      </ul>
      {work.hasCasePanel ? (
        <button
          type="button"
          onClick={() => work.setResultsTab("testcase")}
          className={`${LINK} mt-3`}
        >
          Try your own input
        </button>
      ) : null}
    </>
  );
}

/**
 * A value as people write it: [30, 20], { a: 1 }. Its fields come in the
 * order they have in `like`, so two of them are easy to compare.
 */
function spaced(value: unknown, like?: unknown): string {
  if (Array.isArray(value))
    return `[${value
      .map((one, at) => spaced(one, (like as unknown[] | null)?.[at]))
      .join(", ")}]`;
  if (value && typeof value === "object") {
    const other = like as Record<string, unknown> | null | undefined;
    const order = other && typeof other === "object" ? Object.keys(other) : [];
    const place = (key: string) =>
      order.includes(key) ? order.indexOf(key) : order.length;
    return `{ ${Object.entries(value)
      .sort(([one], [two]) => place(one) - place(two))
      .map(([key, one]) => `${key}: ${spaced(one, other?.[key])}`)
      .join(", ")} }`;
  }
  return JSON.stringify(value) ?? "undefined";
}

/** Lines break after commas and spaces only, never inside a value. */
const Breaking = ({ text }: { text: string }) =>
  text.split(/,(?=\S)/).map((piece, at) => (
    <Fragment key={at}>
      {at > 0 ? (
        <>
          ,<wbr />
        </>
      ) : null}
      {piece}
    </Fragment>
  ));

const callText = (name: string | null | undefined, args: unknown[]) =>
  `${name ?? "fn"}(${args.map((arg) => spaced(arg)).join(", ")})`;

/** The same for a value that came as text; what is not JSON stays as it is. */
function spacedText(text: string, like?: string) {
  const read = (json: string) => JSON.parse(json) as unknown;
  try {
    const value = read(text);
    try {
      return spaced(value, like === undefined ? undefined : read(like));
    } catch {
      return spaced(value);
    }
  } catch {
    return text;
  }
}

/** The tests by name, ticked or crossed. */
function TestList({ tests }: { tests: TestRow[] }) {
  return (
    <ul className="m-0 mt-3.5 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,13.125rem),1fr))] gap-x-4 gap-y-2.25 p-0">
      {tests.map((test) => (
        <li
          key={test.id}
          className="flex items-start gap-2.25 text-[0.9375rem] text-(--text-secondary)"
        >
          <span className="mt-0.75 shrink-0">
            <StatusIcon status={test.status} />
          </span>
          <span className="min-w-0 break-words">
            {test.name}
            <span className="sr-only">, {STATUS_TEXT[test.status]}</span>
            {test.hidden ? (
              <Lock
                size={13}
                weight="fill"
                aria-label="Hidden test"
                className="ml-1.5 inline text-(--muted)"
              />
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

const outputOf = (test: TestRow) =>
  test.actual ??
  (test.value === undefined ? undefined : JSON.stringify(test.value));

/** Input, Expected and Yours of one test, or what went wrong in it. */
function CaseBox({
  test,
  lesson,
  details,
  onGoToLine,
}: {
  test: TestRow;
  lesson: CodingLesson;
  details: boolean;
  onGoToLine: (file: string, line: number) => void;
}) {
  const output = outputOf(test);
  const failed = test.status === "failed";
  const own = isOwnCase(test);
  const { tests, entry } = lesson.exercise;
  const known =
    tests.format === "cases"
      ? tests.cases.find((one) => one.id === test.id)
      : undefined;
  const call = known ? callText(entry.name, known.args) : test.call;
  const rows: [string, string, boolean][] = [];
  if (details && call) rows.push(["Input", call, false]);
  if (details && !own && test.expected !== undefined)
    rows.push(["Expected", spacedText(test.expected, output), false]);
  if (details && output !== undefined)
    rows.push([own ? "Gives" : "Yours", spacedText(output), failed]);
  else if (failed && test.message)
    rows.push(["Problem", failureWords(test.message, details), true]);
  if (rows.length === 0) return null;
  return (
    <div className="mt-3 grid gap-2 rounded-xl bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-4 py-3.25">
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4.5 gap-y-1.75 text-[0.9375rem]">
        {rows.map(([name, value, bad]) => (
          <div key={name} className="contents">
            <dt className="text-(--soft)">{name}</dt>
            <dd
              className={cn(
                MONO,
                "m-0 max-h-36 overflow-auto text-[0.84375rem] leading-relaxed whitespace-pre-wrap [scrollbar-width:thin]",
                bad ? "text-(--code-fail)" : "text-(--text)",
              )}
            >
              <Breaking text={value} />
            </dd>
          </div>
        ))}
      </dl>
      {failed ? (
        <LineLink file={test.file} line={test.line} onGoToLine={onGoToLine} />
      ) : null}
    </div>
  );
}

function Outcome({
  work,
  lesson,
  tests,
  onHelp,
}: {
  work: Work;
  lesson: CodingLesson;
  tests: TestRow[];
  onHelp: () => void;
}) {
  const { report, ran, submitResult, serverCases, serverResults } = work;
  const submit = ran === "submit";
  const details = lesson.exercise.settings.showHiddenInputs;
  // The big tests only our server runs, once it has.
  const big = submit
    ? serverCases.flatMap(({ id, name }): TestRow[] => {
        const result = serverResults.find((one) => one.id === id);
        return result
          ? [
              {
                id,
                name,
                hidden: false,
                status: result.passed ? "passed" : "failed",
                message:
                  result.message ??
                  (result.passed ? undefined : "Too slow on a big input."),
              },
            ]
          : [];
      })
    : [];
  const list = [...tests, ...big];
  const own = list.filter(isOwnCase);
  const checked = list.filter((test) => !isOwnCase(test));
  const passed = submit
    ? (submitResult?.passedCount ?? 0)
    : checked.filter((test) => test.status === "passed").length;
  const total = submit
    ? (submitResult?.totalCount ?? checked.length)
    : checked.length;
  const failed = checked.find((test) => test.status !== "passed");
  const what = submit ? "tests" : "examples";
  const good = total > 0 && passed >= total;

  if (report?.problem)
    return (
      <>
        <Heading tone="text-(--code-fail)">Your code could not run</Heading>
        <div className="-mx-3">
          <ProblemNotice problem={report.problem} onGoToLine={work.goToLine} />
        </div>
        {submit ? <Nudge lesson={lesson} onHelp={onHelp} /> : null}
      </>
    );
  return (
    <>
      {total > 0 ? (
        <Heading tone={good ? "text-(--pass)" : "text-(--code-fail)"}>
          {good
            ? total === 1
              ? `The ${what.slice(0, -1)} passed`
              : `All ${total} ${what} passed`
            : `${passed} of ${total} ${what} passed`}
        </Heading>
      ) : null}
      {submit && submitResult?.serverState === "different" ? (
        <p className={`${LINE} mt-1`}>{DIFFERENT_TEXT}</p>
      ) : null}
      {failed && !good ? (
        <>
          <p className={`${LINE} mt-1`}>
            First one that failed:{" "}
            <b className="text-(--text)">{failed.name}</b>
          </p>
          <CaseBox
            test={failed}
            lesson={lesson}
            details={!failed.hidden || details}
            onGoToLine={work.goToLine}
          />
          {submit ? <Nudge lesson={lesson} onHelp={onHelp} /> : null}
        </>
      ) : !submit && good ? (
        <p className={`${LINE} mt-1`}>
          Now submit to run the hidden tests too.
        </p>
      ) : null}
      {own.map((test, index) => (
        <section key={test.id} aria-label={`Your input ${index + 1}`}>
          <p className={`${LINE} mt-3.5 font-semibold`}>
            Your input{own.length > 1 ? ` ${index + 1}` : ""}
          </p>
          <CaseBox
            test={test}
            lesson={lesson}
            details
            onGoToLine={work.goToLine}
          />
        </section>
      ))}
      <TestList tests={checked} />
      {!submit && work.hasCasePanel ? (
        <button
          type="button"
          onClick={() => work.setResultsTab("testcase")}
          className={`${LINK} mt-4`}
        >
          Try your own input
        </button>
      ) : null}
    </>
  );
}

/** After a failed submit: the next hint, or when it comes. */
function Nudge({
  lesson,
  onHelp,
}: {
  lesson: CodingLesson;
  onHelp: () => void;
}) {
  const key = useDeviceKey(lesson.assignment.id);
  if (lesson.quickCheck) return null;
  const opened = readOpenedHints(key);
  const { hints } = lesson.exercise;
  const at = hints.findIndex((hint) => !opened.includes(hint.id));
  const hint = hints[at];
  if (!hint) return null;
  return (
    <button
      type="button"
      onClick={onHelp}
      className={`mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border-0 bg-(--surface) px-3.5 text-[0.9375rem]! font-semibold! text-(--text) hover:bg-(--selected) ${FOCUS_RING}`}
    >
      <Signpost
        size={20}
        weight="fill"
        aria-hidden="true"
        className="text-(--hue-cyan)"
      />
      {hintIsOpen(hint, lesson.state)
        ? `Hint ${at + 1} is open`
        : `Hint ${at + 1} opens after ${triesLeft(hint.unlockAfterFailedSubmits, lesson.state.failedAttempts)}`}
      <CaretRight
        size={13}
        weight="bold"
        aria-hidden="true"
        className="text-(--soft)"
      />
    </button>
  );
}
