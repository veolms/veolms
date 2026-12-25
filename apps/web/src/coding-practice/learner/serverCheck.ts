import type { CodingTestResult, SubmitCodingResponse } from "@veolms/contracts";
import type { RunReport } from "../runner/runner";

// The web's page titles spell the academy's name out the same way (root.tsx).
const ACADEMY = "ProCodrr";

export const CHECKING_TEXT = `Checking your code on ${ACADEMY}…`;
export const DIFFERENT_TEXT = `${ACADEMY} got a different result. The failing tests below are from ${ACADEMY}.`;
export const COULD_NOT_CHECK_TEXT = `${ACADEMY} could not check this submit. Submit again.`;

/** An answer that has not reached the server: what to say about it. */
export function keptWords({
  passed,
  sendAt,
}: {
  passed: boolean;
  sendAt?: number;
}) {
  const at =
    sendAt &&
    new Date(sendAt).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  return {
    title: passed ? "Passed on this device. Not sent yet." : "Not sent yet.",
    text: at
      ? `You sent many answers in a short time. This one is kept on this device and will be sent at ${at}.`
      : "We could not reach the server. Your code is safe on this device and will be sent when you are back online.",
  };
}

type BigCases = { id: string; name: string }[];

/** The big tests (only our server runs them) that this submit failed. */
export function failedBigTests(
  results: CodingTestResult[],
  serverCases: BigCases = [],
) {
  return serverCases.flatMap(({ id, name }) => {
    const failed = results.find((result) => result.id === id && !result.passed);
    return failed ? [{ name, message: failed.message }] : [];
  });
}

/**
 * The server failed a run this device passed. A big test this device never
 * ran is no disagreement with it.
 */
export function serverDisagrees(
  response: SubmitCodingResponse,
  serverCases: BigCases = [],
) {
  if (response.check.agreed !== false || response.passed) return false;
  const failed = response.check.results.filter((result) => !result.passed);
  return (
    failed.length === 0 ||
    failed.some((result) => !serverCases.some((item) => item.id === result.id))
  );
}

/** A run that passed here, with the tests the server failed shown as failed. */
export function withServerResults(
  report: RunReport,
  results: CodingTestResult[],
): RunReport {
  const server = new Map(results.map((result) => [result.id, result]));
  return {
    ...report,
    tests: report.tests.map((test) => {
      const theirs = server.get(test.id);
      return theirs && !theirs.passed
        ? {
            ...test,
            status: "failed" as const,
            message: theirs.message ?? test.message,
            // What this device saw is not what the server saw.
            actual: undefined,
            value: undefined,
          }
        : test;
    }),
  };
}
