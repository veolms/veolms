/**
 * Runs the test set with a real AI app: see README.md. It costs money, so
 * without `--yes` it only says how much at most.
 */
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { aiAppTasks, BLANK_ACADEMY } from "./tasks.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    /** Task names with commas; all of them when left out. */
    only: { type: "string" },
    model: { type: "string", default: "sonnet" },
    /** Dollars at which one task is stopped. */
    "max-usd": { type: "string", default: "1" },
    out: { type: "string", default: "ai-app-report.md" },
    /** Another `claude` program. */
    claude: { type: "string", default: "claude" },
  },
});

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const maxUsd = Number(values["max-usd"]);
if (!(maxUsd > 0)) stop("--max-usd is a number of dollars above 0.");
const names = aiAppTasks(BLANK_ACADEMY).map((task) => task.id);
const wanted = values.only?.split(",") ?? names;
const unknown = wanted.filter((name) => !names.includes(name));
if (unknown.length > 0)
  stop(
    `There is no task ${unknown.join(", ")}. The tasks: ${names.join(", ")}.`,
  );

if (!values.yes) {
  console.info(
    `${wanted.length} tasks for Claude Code (${values.model}), on a made-up academy.
At the API's price they cost at most $${(wanted.length * maxUsd).toFixed(2)}: each task is stopped at $${maxUsd.toFixed(2)}, and most need far less.
On a Claude subscription they count towards its limits.
Nothing was started. Add --yes to run them.`,
  );
  process.exit(0);
}

// Set before the API reads its settings. A run rebuilds this database.
process.env.FLOW_TEST_DATABASE_URL ??=
  "postgresql://veolms:veolms@localhost:5433/veolms_ai_apps_test";
if (!/_test$/u.test(new URL(process.env.FLOW_TEST_DATABASE_URL).pathname))
  stop(
    "FLOW_TEST_DATABASE_URL must name a database that ends in _test: it is dropped.",
  );
await import("../flows/setup/mcp-env.ts");
const { FLOW_DATABASE_URL } = await import("../flows/setup/flow-env.ts");
const { rebuildTestDatabase } = await import("../flows/setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL);

const { startFlowApp } = await import("../flows/setup/flow-app.ts");
const { startMcp } = await import("../flows/setup/flow-mcp.ts");
const { seedAcademy } = await import("./academy.ts");
const { claudeCode } = await import("./claude-code.ts");
const { reportText } = await import("./report.ts");
const { runTasks } = await import("./run.ts");

const flow = await startFlowApp({ logErrors: true });
const mcp = await startMcp(flow);
const academy = await seedAcademy(flow, mcp);
const about = {
  app: `Claude Code (${values.model})`,
  commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: import.meta.dirname,
    encoding: "utf8",
  }).trim(),
  date: new Date().toISOString().slice(0, 10),
};
const done: Awaited<ReturnType<typeof runTasks>> = [];
await runTasks({
  flow,
  academy,
  address: mcp.address,
  app: claudeCode({ model: values.model, maxUsd, program: values.claude }),
  tasks: aiAppTasks(academy).filter((task) => wanted.includes(task.id)),
  onDone: async (result) => {
    done.push(result);
    console.info(
      `${result.faults.length === 0 ? "right" : "WRONG"} ${result.task.id}${result.faults.map((fault) => `\n  - ${fault}`).join("")}`,
    );
    // After each task: a run that is stopped halfway was paid all the same.
    await writeFile(values.out, reportText(done, about));
  },
});
console.info(`The report: ${values.out}`);
await mcp.close();
await flow.close();
