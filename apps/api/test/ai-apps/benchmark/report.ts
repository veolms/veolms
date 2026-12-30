/** The ways side by side, for a person to read. */
import { readDraft } from "./drafts.ts";
import { JUDGE_SCORES } from "./judge.ts";
import type { Entry } from "./run.ts";
import { CHECK_SCORES } from "./score.ts";
import { WAYS, type Way } from "./ways.ts";

export interface About {
  writer: string;
  judge: string;
  rubric: string;
  commit: string;
  date: string;
}

const SCORES: Record<string, string> = {
  choice: "Right to write it or leave it out",
  ...CHECK_SCORES,
  ...JUDGE_SCORES,
};
const KIND = { quiz: "Quizzes", note: "Notes", lab: "Coding labs" };
const ADDS: Record<Way, string> = {
  A: "",
  B: "The creator's notes",
  C: "The transcript",
  D: "Learners' questions, house rules and checks",
};

const mean = (values: readonly (number | null | undefined)[]) => {
  const known = values.filter((value) => typeof value === "number");
  return {
    count: known.length,
    value: known.reduce((sum, value) => sum + value, 0) / known.length,
  };
};
const cell = (
  values: readonly (number | null | undefined)[],
  show: (value: number) => string,
) => {
  const { count, value } = mean(values);
  return count > 0 ? `${show(value)} (${count})` : "-";
};
const percent = (value: number) => `${Math.round(value * 100)}%`;
const dollars = (value: number) => `$${value.toFixed(2)}`;
const signed = (value: number, show: (value: number) => string) =>
  `${value < 0 ? "-" : "+"}${show(Math.abs(value))}`;
const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
const table = (head: string[], rows: string[][]) =>
  [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");
const tokensOf = ({ run: { tokens } }: Entry) =>
  tokens && tokens.input + tokens.cached + tokens.output;

/** How much better the second is, over the scores that both drafts have. */
function gain(before: Entry, after: Entry): number | null {
  // A lecture that was left out has no scores to compare: see `choice`.
  if (![before, after].every((one) => one.input && !one.judgeError))
    return null;
  // D is told what our checks say, so it passes them: that is no surprise.
  const { passes: _passes, ...compared } = { ...CHECK_SCORES, ...JUDGE_SCORES };
  const both = Object.keys(compared).filter(
    (name) =>
      typeof before.scores?.[name] === "number" &&
      typeof after.scores?.[name] === "number",
  );
  return both.length > 0
    ? mean(both.map((name) => after.scores![name]! - before.scores![name]!))
        .value
    : null;
}

export function benchmarkReport(
  entries: readonly Entry[],
  about: About,
  /** Adarsh's marks from 1 to 4, by the run they belong to. */
  marks: Readonly<Record<string, number>> = {},
): string {
  const manySources = new Set(entries.map((entry) => entry.source)).size > 1;
  // With two transcripts, C and D have a column for each.
  const columnOf = ({ way, source }: Entry) =>
    manySources && (way === "C" || way === "D") ? `${way} ${source}` : way;
  const columns = [...new Set(entries.map(columnOf))].sort();

  const partOf = (kind: Entry["kind"]) => {
    const here = entries.filter((entry) => entry.kind === kind);
    const inColumn = (column: string) =>
      here.filter((entry) => columnOf(entry) === column);
    const line = (
      label: string,
      value: (entry: Entry) => number | null | undefined,
      show: (value: number) => string,
    ) => [
      label,
      ...columns.map((column) => cell(inColumn(column).map(value), show)),
    ];

    const steps = columns.flatMap((to) =>
      columns.flatMap((from) => {
        const [toWay, toSource] = to.split(" ") as [Way, string?];
        const [fromWay, fromSource] = from.split(" ") as [Way, string?];
        const isNext =
          "ABCD".indexOf(toWay) - "ABCD".indexOf(fromWay) === 1 &&
          (fromWay !== "C" || fromSource === toSource);
        const isOtherSource = toWay === "C" && fromWay === "C" && from < to;
        const isAll = fromWay === "A" && toWay === "D";
        if (!isNext && !isOtherSource && !isAll) return [];
        const pairs = inColumn(to).flatMap((after) => {
          const before = inColumn(from).find(
            (entry) => entry.caseId === after.caseId,
          );
          return before && after.worthADraft ? [{ before, after }] : [];
        });
        const gains = pairs.flatMap(
          ({ before, after }) => gain(before, after) ?? [],
        );
        if (gains.length === 0) return [];
        const more = (value: (entry: Entry) => number | null) =>
          mean(
            pairs.map(({ before, after }) => {
              const [one, two] = [value(before), value(after)];
              return one === null || two === null ? null : two - one;
            }),
          );
        const cost = more((entry) => entry.run.costUsd);
        const tokens = more(tokensOf);
        return [
          [
            `${isNext ? ADDS[toWay] : isAll ? "All of it together" : "Another transcript"} (${to} over ${from})`,
            signed(Math.round(mean(gains).value * 100), String),
            `${gains.filter((value) => value > 0.005).length} of ${gains.length}`,
            tokens.count > 0
              ? signed(Math.round(tokens.value), (value) =>
                  value.toLocaleString("en-US"),
                )
              : "?",
            cost.count > 0 ? signed(cost.value, dollars) : "?",
          ],
        ];
      }),
    );

    // The lecture where the ways differ most shows best what they do.
    const drafts = here.filter((entry) => entry.worthADraft && entry.input);
    const spreadOf = (caseId: string) => {
      const values = drafts
        .filter((entry) => entry.caseId === caseId)
        .map(({ scores }) => mean(Object.values(scores ?? {})).value);
      return Math.max(...values) - Math.min(...values);
    };
    const [example] = [...new Set(drafts.map((entry) => entry.caseId))].sort(
      (left, right) => spreadOf(right) - spreadOf(left),
    );
    const examples = drafts
      .filter((entry) => entry.caseId === example)
      .map((entry) => {
        const draft = readDraft(kind, entry.input!);
        const { length } = draft.text;
        return [
          `**${columnOf(entry)}**${entry.why ? `: ${entry.why}` : ""}`,
          `${draft.text.slice(0, 600).trim()}${length > 600 ? " […]" : ""}`.replace(
            /^/gmu,
            "> ",
          ),
          entry.faults.map((fault) => `- ${fault}`).join("\n"),
        ]
          .filter(Boolean)
          .join("\n\n");
      });

    return [
      `## ${KIND[kind]}`,
      table(
        ["Score", ...columns],
        [
          ...Object.entries(SCORES)
            .map(([name, label]) =>
              line(label, (entry) => entry.scores?.[name], percent),
            )
            .filter(([, ...cells]) => cells.some((one) => one !== "-")),
          ...(Object.keys(marks).length > 0
            ? [
                line(
                  "Adarsh's mark, 1 to 4",
                  (entry) => marks[entry.id],
                  (value) => value.toFixed(1),
                ),
              ]
            : []),
          line(
            "Questions or parts",
            (entry) =>
              entry.worthADraft && entry.input
                ? readDraft(kind, entry.input).items.length
                : null,
            (value) => value.toFixed(1),
          ),
          line("Tokens", tokensOf, (value) =>
            Math.round(value).toLocaleString("en-US"),
          ),
          line(
            "Price of a draft",
            (entry) => (entry.run.error ? null : entry.run.costUsd),
            dollars,
          ),
          line(
            "Seconds",
            (entry) => (entry.run.error ? null : entry.seconds),
            (value) => String(Math.round(value)),
          ),
        ],
      ),
      "### What each part adds",
      steps.length > 0
        ? table(
            [
              "Part",
              "Points better",
              "Better in lectures",
              "More tokens",
              "More money for a draft",
            ],
            steps,
          )
        : "There is nothing to compare yet.",
      ...(examples.length > 0
        ? [
            `### Example: ${drafts.find((entry) => entry.caseId === example)!.title}`,
            ...examples,
          ]
        : []),
    ].join("\n\n");
  };

  const lectures = new Set(entries.map((entry) => entry.caseId)).size;
  const failed = entries.filter((entry) => entry.run.error);
  const unknown = entries.filter((entry) => entry.run.costUsd === null).length;
  const notJudged = entries.filter((entry) => entry.judgeError);
  const paid = entries.reduce(
    (sum, entry) => sum + (entry.run.costUsd ?? 0) + entry.judgeCostUsd,
    0,
  );
  const trouble = [
    ...failed.map(({ id, run }) => `- ${id}: the app failed. ${run.error}`),
    ...notJudged.map((one) => `- ${one.id}: not judged. ${one.judgeError}`),
  ];
  return `# How much our setup improves what an AI writes

Lectures: ${lectures}. Drafts: ${entries.length}, written by ${about.writer} and judged by ${about.judge} (${about.rubric}), on ${about.date} with the code of ${[...new Set(entries.map((entry) => entry.commit ?? about.commit))].join(", ")}. All of it at the API's price: about ${dollars(paid)}, the judge with it${unknown ? `; ${unknown} runs did not say their price` : ""}.

The same lectures were written up in these ways:

${Object.entries(WAYS)
  .filter(([way]) => entries.some((entry) => entry.way === way))
  .map(([way, what]) => `- **${way}**: ${what}`)
  .join("\n")}

100% is best. The number behind it says how many drafts it rests on; "-" means that it does not apply. "Points better" is the mean over the scores that both ways have, without "Passes our checks": D is told what they say. With few lectures a small difference is chance: trust one that shows in nearly every lecture, or that Adarsh's own marks show too.

${[...new Set(entries.map((entry) => entry.kind))].map(partOf).join("\n\n")}
${trouble.length > 0 ? `\n## What did not work\n\n${trouble.join("\n")}\n` : ""}`;
}
