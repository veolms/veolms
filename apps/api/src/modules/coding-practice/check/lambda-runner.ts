import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import type { ServerConfig } from "@veolms/config";
import type { CheckInput, CheckReport } from "@veolms/code-checker";
import { resultsFromReport } from "./check-input.ts";
import { CheckUnavailableError, type CodeCheckRunner } from "./check-runner.ts";
import { runFromResults } from "./trust-runner.ts";

const TIMEOUT_MS = 30_000;

export function createLambdaRunner(
  client: Pick<LambdaClient, "send">,
  functionName: string,
): CodeCheckRunner {
  async function invoke(input: CheckInput) {
    let report: CheckReport & { nodeVersion?: string };
    try {
      const response = await client.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: "RequestResponse",
          Payload: JSON.stringify(input),
        }),
        { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
      );
      if (response.FunctionError)
        throw new Error(`Lambda ${response.FunctionError}`);
      report = JSON.parse(Buffer.from(response.Payload ?? []).toString());
    } catch (error) {
      throw new CheckUnavailableError(
        `The check could not run: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!Array.isArray(report?.results) || report.error)
      throw new CheckUnavailableError(
        report?.error ?? "The check returned no results.",
      );
    return report;
  }
  return {
    kind: "lambda",
    report: invoke,
    async check(input: CheckInput) {
      const report = await invoke(input);
      const broken = report.results.find((result) => result.broken);
      if (broken) throw new CheckUnavailableError(broken.message);
      return runFromResults(
        resultsFromReport(input.tests, report),
        report.nodeVersion ?? "lambda",
      );
    },
  };
}

/** Same credentials as the fleet's client, but its own region (not the fleet's). */
export function lambdaClientFor(config: ServerConfig): LambdaClient {
  const accessKeyId = config.FLEET_MANAGER_ACCESS_KEY_ID;
  const secretAccessKey = config.FLEET_MANAGER_SECRET_ACCESS_KEY;
  return new LambdaClient({
    region:
      config.CODE_CHECK_LAMBDA_REGION ||
      config.FLEET_MANAGER_LAMBDA_REGION ||
      config.STORAGE_REGION,
    credentials:
      accessKeyId && secretAccessKey
        ? { accessKeyId, secretAccessKey }
        : undefined,
  });
}
