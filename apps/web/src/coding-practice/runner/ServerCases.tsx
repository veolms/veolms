import type { CodingLesson, CodingTestResult } from "@veolms/contracts";
import { TestResultList } from "../learner/TestResults";
import type { TestRow } from "./runner";

/** The big tests only our server runs. */
export function serverCasesOf(exercise: CodingLesson["exercise"]) {
  return exercise.serverCases ?? [];
}

/** Their rows under the device's results: waiting, or the server's outcome. */
export function ServerCases({
  cases,
  results,
  checking = false,
}: {
  cases: { id: string; name: string }[];
  /** The server's results of the last submit; none before it. */
  results: CodingTestResult[];
  /** The server has the submit and has not answered yet. */
  checking?: boolean;
}) {
  if (cases.length === 0) return null;
  const rows: TestRow[] = cases.map(({ id, name }) => {
    const result = results.find((item) => item.id === id);
    return {
      id,
      name,
      hidden: false,
      status: result
        ? result.passed
          ? "passed"
          : "failed"
        : checking
          ? "running"
          : "pending",
      message: result?.message,
    };
  });
  return (
    <section aria-label="Big tests">
      <p className="px-4 pt-3 text-sm font-semibold text-(--text)">
        Big tests
        {results.length === 0 ? (
          <span className="font-normal text-(--muted)">
            {" "}
            · {checking ? "Checking…" : "Runs when you submit"}
          </span>
        ) : null}
      </p>
      <TestResultList tests={rows} showHiddenDetails={false} />
    </section>
  );
}
