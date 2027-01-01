/**
 * How often Veo decides right, on messages whose right answer is known.
 *
 *   node apps/api/test/manual/veo-eval/run.ts <messages.jsonl>
 *       checks the file and says what a run would cost; asks no AI
 *   node apps/api/test/manual/veo-eval/run.ts <messages.jsonl> --live
 *       asks the real Jev, with the key in TYPESAFE_API_KEY
 *
 * --code <folder>  measure the Veo of another checkout (what is live now)
 * --most <usd>     stop before this much is spent (1 when left out)
 * --out <file>     where the full result goes (beside the messages)
 *
 * The messages and the results stay outside this repository. Only ids are
 * printed, and personal details are taken out before Jev reads anything.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { AI_MODELS } from "@veolms/contracts";

import { AiProviderError } from "../../../src/modules/ai/providers/provider.ts";
import { createTypesafeProvider } from "../../../src/modules/ai/providers/typesafe.provider.ts";
import { decideOne, loadVeo, type AskJev } from "./decide.ts";
import { readMessages } from "./messages.ts";
import { report, type Row, type Share } from "./score.ts";

const REPOSITORY = path.resolve(import.meta.dirname, "../../../../..");
const AT_ONCE = 4;
/** Rough size of one call, only to say beforehand what a run costs. */
const TOKENS_A_CALL = 3_000;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    live: { type: "boolean", default: false },
    code: { type: "string", default: REPOSITORY },
    most: { type: "string", default: "1" },
    out: { type: "string" },
  },
});

const inRepository = (file: string) => {
  const from = path.relative(REPOSITORY, file);
  return !from.startsWith("..") && !path.isAbsolute(from);
};
const stop = (why: string): never => {
  console.error(why);
  process.exit(1);
};

const file = path.resolve(positionals[0] ?? stop("Which file of messages?"));
const out = path.resolve(
  values.out ?? file.replace(/\.jsonl$/, "") + ".result.json",
);
if (inRepository(file) || inRepository(out))
  stop("Keep the messages and the result outside this repository.");
const most = Number(values.most);
if (!(most > 0)) stop("--most takes an amount in dollars.");

const model = AI_MODELS.find((one) => one.provider === "typesafe")!;
const costOf = (tokens: number) =>
  (tokens / 1_000_000) * (model.inputUsdPerMillion ?? 0);

const messages = readMessages(await readFile(file, "utf8"));
const count = (is: (one: (typeof messages)[number]) => boolean) =>
  messages.filter(is).length;
console.log(
  `${messages.length} messages: ${count((m) => m.lang === "en")} English, ${count((m) => m.lang === "hi")} Hindi, ${count((m) => m.lang === "hinglish")} Hinglish; ${count((m) => m.from === "team")} from the team, ${count((m) => m.expect.mustReach)} must reach the team, ${count((m) => m.expect.junk)} junk.`,
);
console.log(
  `A run costs about $${costOf(messages.length * TOKENS_A_CALL).toFixed(3)}.`,
);
if (!values.live) process.exit(0);

const apiKey =
  process.env["TYPESAFE_API_KEY"] || stop("TYPESAFE_API_KEY is not set.");
const jev = createTypesafeProvider({ apiKey, workspaceId: null });
const veo = await loadVeo(path.resolve(values.code));

let spent = 0;
const ask: AskJev = (input, questions) =>
  jev.decide!({ model: model.id, input, questions });

const rows: Row[] = [];
const failed: Array<{ id: string; why: string }> = [];
const waiting = [...messages];
async function work() {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    // What the calls now running cost is not known yet.
    if (spent + costOf(TOKENS_A_CALL * AT_ONCE) > most) {
      waiting.unshift(next);
      return;
    }
    const started = performance.now();
    try {
      const { decided, usage } = await decideOne(veo, next, ask);
      spent += costOf(usage?.inputTokens ?? 0);
      const ms = usage ? Math.round(performance.now() - started) : null;
      rows.push({ message: next, decided, ms });
    } catch (error) {
      if (error instanceof AiProviderError && error.code === "invalid_key")
        stop("Jev refused the key.");
      failed.push({
        id: next.id,
        why: error instanceof AiProviderError ? error.code : "error",
      });
    }
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, work));

const result = report(rows);
const percent = ({ right, of }: Share) =>
  of ? `${((100 * right) / of).toFixed(1)}% (${right} of ${of})` : "none";
console.log(`
Right outcome               ${percent(result.outcome)}
Right category              ${percent(result.category)}   goal 90%
Payment/access reach team   ${percent(result.reach)}   goal 100%
Junk among the tickets      ${percent(result.junk)}   goal under 2%
Right earlier ticket        ${percent(result.followUps)}
${Object.entries(result.byLanguage)
  .map(([lang, share]) => `All right, ${lang.padEnd(16)} ${percent(share)}`)
  .join("\n")}
Jev's time                  ${result.ms ? `half within ${result.ms.p50} ms, 95 of 100 within ${result.ms.p95} ms` : "none"}
Cost                        $${spent.toFixed(4)}`);
if (failed.length) console.log(`Not answered: ${failed.length}`);
if (waiting.length)
  console.log(`Stopped at the limit of $${most}: ${waiting.length} left.`);
await writeFile(
  out,
  JSON.stringify({ code: values.code, ...result, failed, spent }, null, 2),
);
console.log(`Which ones were wrong: ${out}`);
