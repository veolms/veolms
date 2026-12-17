import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ssh } from "../ssh.ts";
import { runTool, type DeployContext } from "../tools.ts";
import type { ChatModel, ModelTurn, ToolOutcome } from "./model.ts";
import { runAgent } from "./run.ts";

/** A pretend server: answers commands from a table. */
function fakeSsh(answers: Array<[RegExp, string]>, ran: string[]): Ssh {
  const run = async (command: string) => {
    ran.push(command);
    const hit = answers.find(([pattern]) => pattern.test(command));
    return { code: 0, output: hit ? hit[1] : "", timedOut: false };
  };
  return {
    target: { host: "203.0.113.9", port: 22, username: "root" },
    remoteIp: "127.0.0.1",
    fingerprint: "SHA256:test",
    firstVisit: false,
    sudo: "root",
    exec: run,
    execRoot: run,
    close() {},
  } as unknown as Ssh;
}

function context(ssh: Ssh, shown: string[]): DeployContext {
  return {
    connect: async () => ssh,
    current: () => ssh,
    showSetupLink: (link) => {
      shown.push(link);
      return true;
    },
    showPrivately: () => true,
    settingsCommand: (feature) =>
      `npx veolms-deploy settings ${feature} --host 203.0.113.9`,
    installCommand: "curl -fsSL https://veolms.org/install | sh -s --",
  };
}

test("install runs in the background with quoted options", async () => {
  const ran: string[] = [];
  const ssh = fakeSsh(
    [
      [/test -f/, "NO"],
      [/nohup/, "STARTED"],
    ],
    ran,
  );
  const result = await runTool(context(ssh, []), "install_veolms", {
    domain: "HTTPS://Learn.Example.com/",
    academy_name: "Asha's Academy",
  });
  assert.equal(result.isError, false, result.output);
  const start = ran.find((command) => command.includes("nohup"))!;
  assert.match(start, /--domain '\\''learn\.example\.com'\\''/);
  assert.match(start, /Asha'\\''\\'\\'''\\''s Academy/);
  assert.match(start, /VEOLMS_JOB_EXIT=\$\?/);
});

test("install refuses a bad domain and does not touch the server", async () => {
  const ran: string[] = [];
  const result = await runTool(
    context(fakeSsh([], ran), []),
    "install_veolms",
    {
      domain: "learn example; rm -rf /",
      academy_name: "x",
    },
  );
  assert.equal(result.isError, true);
  assert.equal(ran.length, 0);
});

test("progress hides the setup key from the AI and shows it to the creator", async () => {
  const log =
    "Starting…\n    https://learn.example.com/setup#key=veo_setup_SECRET1\nVEOLMS_JOB_EXIT=0\n";
  const shown: string[] = [];
  const result = await runTool(
    context(fakeSsh([[/tail -c/, log]], []), shown),
    "install_progress",
    { wait_seconds: 0 },
  );
  assert.match(result.output, /Finished successfully/);
  assert.ok(!result.output.includes("SECRET1"));
  assert.deepEqual(shown, [
    "https://learn.example.com/setup#key=veo_setup_SECRET1",
  ]);
});

test("a failed install is reported as failed", async () => {
  const result = await runTool(
    context(fakeSsh([[/tail -c/, "boom\nVEOLMS_JOB_EXIT=1\n"]], []), []),
    "install_progress",
    { wait_seconds: 0 },
  );
  assert.match(result.output, /FAILED \(exit code 1\)/);
});

test("run_command waits for the creator's answer", async () => {
  const ran: string[] = [];
  const ssh = fakeSsh([], ran);
  const ctx = { ...context(ssh, []), approveCommand: async () => false };
  const result = await runTool(ctx, "run_command", {
    command: "docker ps",
    why: "See what runs",
  });
  assert.match(result.output, /did not allow/);
  assert.equal(ran.length, 0);
});

test("the loop runs tools, returns results, then asks the creator", async () => {
  const sent: Array<{ outcomes?: ToolOutcome[]; text?: string }> = [];
  const usage = { input: 1000, output: 200, cacheRead: 5000, cacheWrite: 2000 };
  const turns: ModelTurn[] = [
    {
      text: "Connecting.",
      calls: [
        { id: "1", name: "connect_server", input: { host: "203.0.113.9" } },
      ],
      ending: "tools",
      usage,
    },
    {
      text: "",
      calls: [{ id: "2", name: "no_such_tool", input: {} }],
      ending: "tools",
      usage,
    },
    { text: "All done.", calls: [], ending: "done", usage },
  ];
  const model: ChatModel = {
    label: "Claude (claude-opus-5-5)",
    model: "claude-opus-5-5",
    async send(input) {
      sent.push(input);
      return turns.shift()!;
    },
  };
  const said: string[] = [];
  const statuses: string[] = [];
  const ssh = fakeSsh(
    [[/os-release/, "System: Ubuntu 24.04 (x86_64)\nMemory: 3900 MB"]],
    [],
  );
  const total = await runAgent({
    model,
    context: context(ssh, []),
    firstMessage: "Please set up VeoLMS.",
    io: {
      say: (text) => said.push(text),
      status: (text) => statuses.push(text),
      ask: async () => "",
    },
  });
  assert.deepEqual(total, {
    input: 3000,
    output: 600,
    cacheRead: 15000,
    cacheWrite: 6000,
  });
  // 3 × (1000×$4 + 2000×$5 cache write + 200×$20 + 5000×$0.20) per million = $0.057
  assert.equal(
    statuses.at(-1),
    "Claude (claude-opus-5-5) used 24,600 tokens: 24,000 in (15,000 read from cache at a lower price), 600 out. About $0.06 at list price; your provider's usage page shows the exact amount.",
  );
  assert.deepEqual(said, ["Connecting.", "All done."]);
  assert.equal(sent.length, 3);
  assert.match(
    sent[1]!.outcomes![0]!.output,
    /Connected to 203\.0\.113\.9[\s\S]*Ubuntu 24\.04/,
  );
  assert.equal(sent[2]!.outcomes![0]!.isError, true);
});
