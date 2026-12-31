/** What a run showed, for a person to read. */
import { callName } from "./check.ts";
import type { TaskResult } from "./run.ts";

const thousands = (value: number) => Math.round(value).toLocaleString("en-US");
/** About four characters to a token. */
const answerTokens = ({ calls }: TaskResult) =>
  calls.reduce((sum, call) => sum + call.text.length, 0) / 4;
const tokensOf = ({ run: { tokens } }: TaskResult) =>
  tokens && tokens.input + tokens.cached + tokens.output;
const sum = (values: (number | null)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0);
const quoted = (text: string) => text.trim().replace(/^/gmu, "> ");

/** Each call once, with how often it was made and refused. */
function callsOf({ calls }: TaskResult): string {
  const counted = new Map<string, { made: number; refused: number }>();
  for (const call of calls) {
    const count = counted.get(callName(call)) ?? { made: 0, refused: 0 };
    count.made += 1;
    if (call.isError) count.refused += 1;
    counted.set(callName(call), count);
  }
  return (
    [...counted]
      .map(
        ([name, { made, refused }]) =>
          `${name}${made > 1 ? ` ×${made}` : ""}${refused ? ` (${refused} refused)` : ""}`,
      )
      .join(", ") || "none"
  );
}

export function reportText(
  results: readonly TaskResult[],
  about: { app: string; commit: string; date: string },
): string {
  const passed = results.filter((one) => one.faults.length === 0);
  const cost = sum(results.map((one) => one.run.costUsd));
  const unknown = results.filter((one) => one.run.costUsd === null).length;
  const table = results.map((one) =>
    [
      "",
      one.faults.length === 0 ? "right" : "**wrong**",
      one.task.id,
      one.calls.length,
      one.calls.filter((call) => call.isError).length,
      thousands(answerTokens(one)),
      tokensOf(one) === null ? "?" : thousands(tokensOf(one)!),
      one.run.costUsd === null ? "?" : `$${one.run.costUsd.toFixed(3)}`,
      `${one.seconds} s`,
      "",
    ]
      .join(" | ")
      .trim(),
  );
  const details = results.map((one) =>
    [
      `### ${one.task.id} (${one.faults.length === 0 ? "right" : "wrong"})`,
      `Asked as ${one.task.as}: ${one.task.ask}`,
      ...(one.faults.length
        ? [one.faults.map((fault) => `- **${fault}**`).join("\n")]
        : []),
      ...(one.look.length
        ? [
            `Look at this, it may be fine:\n\n${one.look.map((look) => `- ${look}`).join("\n")}`,
          ]
        : []),
      `Calls: ${callsOf(one)}`,
      ...(one.run.reply ? [quoted(one.run.reply)] : []),
    ].join("\n\n"),
  );
  return `# The test set for AI apps: ${passed.length} of ${results.length} tasks right

${about.app}, on ${about.date}, with the code of ${about.commit}.

All tasks together: ${thousands(sum(results.map(tokensOf)))} tokens, of them ${thousands(sum(results.map((one) => one.run.tokens?.cached ?? null)))} read again from the cache; about $${cost.toFixed(2)} at the API's price${unknown ? `, and ${unknown} tasks that did not say their price` : ""}.

"Answers" are the tokens our own answers brought into the chat (characters ÷ 4). "Tokens" is what the app says it used in all, each turn counting the whole chat again.

| Result | Task | Calls | Refused | Answers | Tokens | Price | Time |
| --- | --- | --- | --- | --- | --- | --- | --- |
${table.join("\n")}

## Each task

${details.join("\n\n")}
`;
}
