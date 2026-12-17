import { DEPLOY_TOOLS, runTool, type DeployContext } from "../tools.ts";
import type { ChatModel, ModelTurn, ToolOutcome } from "./model.ts";
import { addUsage, NO_USAGE, usageLine, type Usage } from "./usage.ts";

export interface AgentIo {
  /** Shows the AI's words to the creator. */
  say(text: string): void;
  /** One short line about a tool starting or ending. */
  status(text: string): void;
  /** Asks the creator for a follow-up; an empty answer ends the session. */
  ask(question: string): Promise<string>;
}

const MAX_TURNS = 60;

/** The loop: ask the model, run the tools it picks, give back the results. */
export async function runAgent(options: {
  model: ChatModel;
  context: DeployContext;
  io: AgentIo;
  firstMessage: string;
  /** False: stop after the first answer without tools (tests, --yes runs). */
  conversation?: boolean;
}): Promise<Usage> {
  const { model, context, io } = options;
  let used: Usage = NO_USAGE;
  const send = async (
    input: Parameters<ChatModel["send"]>[0],
  ): Promise<ModelTurn> => {
    const turn = await model.send(input);
    used = addUsage(used, turn.usage);
    return turn;
  };
  try {
    await loop(options, send);
  } finally {
    // Shown however the run ends: finished, stopped or failed.
    const line = usageLine(model.label, model.model, used);
    if (line) io.status(line);
  }
  return used;
}

async function loop(
  options: {
    context: DeployContext;
    io: AgentIo;
    firstMessage: string;
    conversation?: boolean;
  },
  send: ChatModel["send"],
): Promise<void> {
  const { context, io } = options;
  let turn = await send({ text: options.firstMessage });

  for (let count = 1; ; count++) {
    if (turn.text.trim()) io.say(turn.text.trim());

    if (turn.ending === "refused") {
      io.status(
        "The AI declined to continue. Try again, or use another AI provider.",
      );
      return;
    }
    if (count >= MAX_TURNS) {
      io.status(
        `Stopped after ${MAX_TURNS} steps. Run it again to carry on from where the server is now.`,
      );
      return;
    }
    if (turn.ending === "cut") {
      turn = await send({
        text: "Your last answer was cut off. Continue, more briefly.",
      });
      continue;
    }
    if (turn.calls.length === 0) {
      if (options.conversation === false) return;
      const reply = (
        await io.ask("Reply to the AI, or press Enter to finish")
      ).trim();
      if (!reply) return;
      turn = await send({ text: reply });
      continue;
    }

    const outcomes: ToolOutcome[] = [];
    for (const call of turn.calls) {
      const tool = DEPLOY_TOOLS.find(
        (candidate) => candidate.name === call.name,
      );
      io.status(`→ ${tool?.title ?? call.name}`);
      const result = await runTool(context, call.name, call.input);
      io.status(
        result.isError ? `  ✗ ${firstLine(result.output)}` : `  ✓ done`,
      );
      outcomes.push({ call, ...result });
    }
    turn = await send({ outcomes });
  }
}

function firstLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim()) ?? "";
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}
