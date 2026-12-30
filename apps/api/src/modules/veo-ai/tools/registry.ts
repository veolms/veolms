import {
  pendingActionDraftSchema,
  VEO_AI_DATA_NOTE,
  type AiConnectionScope,
  type PendingActionAnswer,
  type PendingActionDraft,
  type AiCallVia,
  type Permission,
  type VeoAiDoor,
  type VeoAiToolKind,
  type VeoAiToolOutcome,
} from "@veolms/contracts";
import type { FastifyBaseLogger } from "fastify";
import type { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import type { ActionSpec } from "../actions/action.ts";
import type { ReadToolServices } from "./tool-services.ts";
import { safeError, toLearnerCodes } from "./learner-codes.ts";
import { scrubbed } from "./staff-text.ts";

/** Calls one person may make in a minute, all tools together. */
export const TOOL_CALLS_PER_MINUTE = 30;
/** Calls one person may make in 24 hours (chat-first design 6.4). */
export const TOOL_CALLS_PER_DAY = 2000;
/** Change and confirm calls one person may make in a minute. */
export const CHANGE_CALLS_PER_MINUTE = 10;
/** One connection gets less than its person, so one app cannot use it all up. */
export const CONNECTION_CALLS_PER_MINUTE = 20;
export const CONNECTION_CALLS_PER_DAY = 1000;
export const CONNECTION_CHANGES_PER_MINUTE = 7;

export interface ToolActor {
  id: string;
  roles: readonly string[];
  /** The AI app connection the call came through; none from the app. */
  connectionId?: string | null;
  /** What the connection may do; absent for the app itself (everything). */
  scopes?: readonly string[];
  /** Where the call came from, for the limits and logs of our own routes. */
  ip?: string;
}

/**
 * Where a job's ownership check lives (chat-first design, P1 checklist):
 * the registry's course check on `courseOf`, the service it calls, its own
 * code, or none because it reads nothing of the academy's.
 */
export type ToolOwnership =
  | { by: "registry" }
  | { by: "service"; where: string }
  | { by: "job"; where: string }
  | { by: "none"; why: string };

type ToolRun<In, Out, Services> = (
  services: Services,
  actor: ToolActor,
  input: In,
  call: { via: AiCallVia },
) => Promise<Out>;

/**
 * One VeoAI tool: a plain function `(services, actor, input) -> output`.
 * It never reads the request: the app's route and MCP later both call it.
 */
export interface ToolDefinition<In, Out, Services> {
  name: string;
  kind: VeoAiToolKind;
  /** The tool or door an AI app reaches it through. */
  door: VeoAiDoor;
  /** Its action inside the door; none for a plain tool. */
  action?: string;
  /** For a door's `help`: what the action does, and an input that works. */
  help?: { does: string; example: unknown };
  ownership: ToolOwnership;
  /**
   * Its answer holds course or learner text, which could be written to
   * trick an AI: to an AI app it goes as `{ data, note }`. Required, so a
   * new job cannot leave it out by mistake.
   */
  untrusted: boolean;
  input: z.ZodType<In>;
  output: z.ZodType<Out>;
  /**
   * Checked with `assertCanManageCourse` on the course `courseOf` names, on
   * the person alone when it names none. Null: any connected staff person
   * (only a job that reaches no course).
   */
  permission: Permission | null;
  /** Only a role that reaches every course counts (academy-wide lists). */
  platformWide?: boolean;
  /** The course the call reaches; null when it reaches none. */
  courseOf: (input: In) => string | null;
  /** Ids besides the course that the call touched, for the audit row. */
  touches?: (input: In, output: Out) => string[];
  /**
   * For a change learners might see at once: the request to confirm, or null
   * when it may simply run. Needs the confirm or the change right to match.
   */
  asks?: (
    services: ReadToolServices,
    actor: ToolActor,
    input: In,
  ) => Promise<PendingActionDraft | null>;
  /** How often one person may do it in 24 hours, in all or on one course. */
  perDay?: { limit: number; by: "person" | "course" };
  /** Of an action: what the Confirm click looks at and runs again. */
  spec?: ActionSpec<In>;
  run: ToolRun<In, Out, Services>;
}

/**
 * A tool in the runner's list: read and change jobs get all services, a
 * confirm job only the read ones, so one that writes fails the typecheck.
 */
export type AnyTool<Services, ReadServices = Services> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a list of tools with different shapes
  | (ToolDefinition<any, any, Services> & { kind: "read" | "change" })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above
  | (ToolDefinition<any, any, ReadServices> & { kind: "confirm" });

export function defineTool<
  In,
  Out,
  Services = unknown,
  Kind extends VeoAiToolKind = VeoAiToolKind,
>(tool: ToolDefinition<In, Out, Services> & { kind: Kind }) {
  return tool;
}

/** The job behind a door's action (a plain tool has no action). */
export function findJob<T extends { door: VeoAiDoor; action?: string }>(
  tools: readonly T[],
  door: VeoAiDoor,
  action?: string,
): T | undefined {
  return tools.find((tool) => tool.door === door && tool.action === action);
}

/** Every job behind one door. */
export function jobsOf<T extends { door: VeoAiDoor }>(
  tools: readonly T[],
  door: VeoAiDoor,
): T[] {
  return tools.filter((tool) => tool.door === door);
}

export interface ToolCallRow {
  user_id: string;
  tool: string;
  door: VeoAiDoor;
  action: string | null;
  kind: VeoAiToolKind;
  course_id: string | null;
  connection_id: string | null;
  via: AiCallVia;
  outcome: VeoAiToolOutcome;
}

/** The person's earlier calls that count against the limits, limited ones left out. */
export interface ToolCallCounts {
  id: string;
  /** All calls in the last minute. */
  minute: number;
  /** All calls in the last 24 hours. */
  day: number;
  /** Change and confirm calls in the last minute. */
  changes: number;
  /** The same three for this call's connection alone; 0 without one. */
  connectionMinute: number;
  connectionDay: number;
  connectionChanges: number;
  /** Calls of this same tool in the last 24 hours that were not refused: on
   * any course, and on this call's course. */
  toolDay: number;
  toolCourseDay: number;
}

export interface ToolRunnerDeps<Services, ReadServices = Services> {
  tools: readonly AnyTool<Services, ReadServices>[];
  services: Services;
  /** What a confirm job gets: no method that writes. */
  readServices: ReadServices;
  now?: () => Date;
  /**
   * Writes the call's audit row now, before the tool runs, and counts the
   * person's calls before this one (see ToolCallCounts). Count and insert
   * are one step (under a lock), so calls sent at once cannot all see room.
   */
  claimCall: (row: ToolCallRow, now: Date) => Promise<ToolCallCounts>;
  /** Sets how the claimed call ended and what it touched; once only. */
  finishCall: (
    id: string,
    outcome: VeoAiToolOutcome,
    touched: string[],
  ) => Promise<void>;
  logger?: Pick<FastifyBaseLogger, "error">;
  /** Saves a confirm job's request as waiting; nothing else happens. */
  createPending: (
    actor: ToolActor,
    request: PendingActionDraft & { door: VeoAiDoor; action: string },
  ) => Promise<PendingActionAnswer>;
  /** This staff person's codes for these learners, made on first meeting. */
  codesFor: (
    staffId: string,
    learnerIds: readonly string[],
  ) => Promise<Map<string, string>>;
  /** This staff person's codes for those of these usernames (in small
   * letters) that are learners'. */
  codesOfUsernames: (
    staffId: string,
    usernames: readonly string[],
  ) => Promise<Map<string, string>>;
  /** 403 when the actor lacks the permission (a job that reaches no course). */
  assertAllowed: (
    actor: ToolActor,
    permission: Permission,
    platformWide?: boolean,
  ) => Promise<void>;
  /** 404 when the course does not exist, 403 when the actor may not manage it. */
  assertCanManage: (
    actor: ToolActor,
    courseId: string,
    permission: Permission,
  ) => Promise<void>;
}

// An issue quotes the caller's own keys, which may be a megabyte long.
const short = (text: string) =>
  text.length > 300 ? `${text.slice(0, 300)}...` : text;

const tooMany = (message: string) =>
  new AppError(429, "VEO_AI_TOOL_LIMIT", message);

/** Which limit, if any, the call is over: the person's, then the connection's. */
function limitError(
  counts: ToolCallCounts,
  { kind, perDay }: Pick<AnyTool<never>, "kind" | "perDay">,
  connected: boolean,
) {
  const today = perDay?.by === "course" ? counts.toolCourseDay : counts.toolDay;
  if (perDay && today >= perDay.limit)
    return tooMany(
      `At most ${perDay.limit} of these in 24 hours${perDay.by === "course" ? " on one course" : ""}. Try again tomorrow, or do it in ProCodrr.`,
    );
  if (counts.day >= TOOL_CALLS_PER_DAY)
    return tooMany(
      `Too many VeoAI tool calls: at most ${TOOL_CALLS_PER_DAY.toLocaleString("en")} in 24 hours. Try again in a few hours, as older calls drop out of the 24 hours.`,
    );
  if (counts.minute >= TOOL_CALLS_PER_MINUTE)
    return tooMany(
      `Too many VeoAI tool calls: at most ${TOOL_CALLS_PER_MINUTE} a minute. Wait a minute and try again.`,
    );
  if (kind !== "read" && counts.changes >= CHANGE_CALLS_PER_MINUTE)
    return tooMany(
      `Too many VeoAI changes: at most ${CHANGE_CALLS_PER_MINUTE} a minute. Wait a minute and try again.`,
    );
  if (!connected) return null;
  if (counts.connectionDay >= CONNECTION_CALLS_PER_DAY)
    return tooMany(
      `Too many calls from this app: at most ${CONNECTION_CALLS_PER_DAY.toLocaleString("en")} in 24 hours. Try again in a few hours, as older calls drop out of the 24 hours.`,
    );
  if (counts.connectionMinute >= CONNECTION_CALLS_PER_MINUTE)
    return tooMany(
      `Too many calls from this app: at most ${CONNECTION_CALLS_PER_MINUTE} a minute. Wait a minute and try again.`,
    );
  if (
    kind !== "read" &&
    counts.connectionChanges >= CONNECTION_CHANGES_PER_MINUTE
  )
    return tooMany(
      `Too many changes from this app: at most ${CONNECTION_CHANGES_PER_MINUTE} a minute. Wait a minute and try again.`,
    );
  return null;
}

/** What a job's kind needs the connection to be allowed; reading is always. */
const SCOPE_OF_KIND: Record<
  VeoAiToolKind,
  { scope: AiConnectionScope; refusal: string } | null
> = {
  read: null,
  change: {
    scope: "procodrr.write",
    refusal: "Your connection may not change things.",
  },
  confirm: {
    scope: "procodrr.confirm",
    refusal: "Your connection may not ask for confirms.",
  },
};

/** Whether the connection allows this kind of job; the app itself always does. */
export function mayUseKind(
  actor: Pick<ToolActor, "scopes">,
  kind: VeoAiToolKind,
): boolean {
  const needed = SCOPE_OF_KIND[kind];
  return !needed || !actor.scopes || actor.scopes.includes(needed.scope);
}

/** The same for a job; one that runs or asks is listed for either right. */
export const mayUseTool = (
  actor: Pick<ToolActor, "scopes">,
  tool: { kind: VeoAiToolKind; asks?: unknown },
): boolean =>
  mayUseKind(actor, tool.kind) ||
  (tool.asks !== undefined && mayUseKind(actor, "confirm"));

function assertScope(actor: ToolActor, kind: VeoAiToolKind): void {
  if (!mayUseKind(actor, kind))
    throw new AppError(403, "VEO_AI_SCOPE", SCOPE_OF_KIND[kind]!.refusal);
}

/** A person's mistake (bad input, no right, too many calls) or ours. */
const outcomeOf = (error: unknown): VeoAiToolOutcome =>
  error instanceof AppError && error.statusCode < 500 ? "refused" : "failed";

/**
 * Runs one tool: the per-person limits, input checked, the course
 * permission, the tool, its output checked, then learner ids swapped for
 * codes and personal fields dropped (errors too). Every call that names a real tool leaves one
 * audit row, refused and failed ones too.
 */
export async function runTool<Services, ReadServices>(
  deps: ToolRunnerDeps<Services, ReadServices>,
  actor: ToolActor,
  name: string,
  rawInput: unknown,
  via: AiCallVia,
): Promise<unknown> {
  const tool = deps.tools.find((item) => item.name === name);
  if (!tool)
    throw new AppError(
      404,
      "VEO_AI_TOOL_NOT_FOUND",
      `There is no VeoAI tool named "${name.slice(0, 60)}".`,
    );

  const parsed = tool.input.safeParse(rawInput ?? {});
  const courseId = parsed.success ? tool.courseOf(parsed.data) : null;
  const now = deps.now?.() ?? new Date();
  // Until the call ends it reads "failed": a call cut off midway stays so.
  const claim = await deps.claimCall(
    {
      user_id: actor.id,
      tool: tool.name,
      door: tool.door,
      action: tool.action ?? null,
      kind: tool.kind,
      course_id: courseId,
      connection_id: actor.connectionId ?? null,
      via,
      outcome: "failed",
    },
    now,
  );
  const touched: string[] = courseId === null ? [] : [courseId];
  // The audit write never replaces the tool's own result or error.
  const finish = (outcome: VeoAiToolOutcome) =>
    deps.finishCall(claim.id, outcome, touched).catch((error: unknown) => {
      deps.logger?.error(
        { err: error, tool: tool.name },
        "VeoAI tool audit write failed",
      );
    });

  let output: unknown;
  const limited = limitError(claim, tool, Boolean(actor.connectionId));
  try {
    // Limits first: a blocked app sending bad input is still "limited".
    if (limited) {
      await finish("limited");
      throw limited;
    }
    if (!mayUseTool(actor, tool)) assertScope(actor, tool.kind);
    if (!parsed.success)
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `The input for ${tool.name} is not valid.`,
        parsed.error.issues.slice(0, 50).map((issue) => ({
          path: short(issue.path.join(".")),
          message: short(issue.message),
        })),
      );

    if (tool.permission === null) {
      if (courseId !== null)
        throw new Error(`${tool.name} reaches a course with no permission.`);
    } else if (courseId === null)
      await deps.assertAllowed(actor, tool.permission, tool.platformWide);
    else await deps.assertCanManage(actor, courseId, tool.permission);

    const call = { via };
    // A job that asks only describes the action; it is saved as waiting here.
    let draft: PendingActionDraft | null = null;
    if (tool.kind === "confirm")
      draft = pendingActionDraftSchema.parse(
        tool.output.parse(
          await tool.run(deps.readServices, actor, parsed.data, call),
        ),
      );
    else if (tool.asks)
      draft = await tool.asks(
        deps.readServices as ReadToolServices,
        actor,
        parsed.data,
      );
    if (tool.asks) assertScope(actor, draft ? "confirm" : tool.kind);
    if (draft) {
      touched.push(...(tool.touches?.(parsed.data, draft) ?? []));
      // Only the course the permission was checked on may be asked about.
      if (draft.courseId !== courseId)
        throw new Error(
          `${tool.name} described an action on another course than the one checked.`,
        );
      const answer = await deps.createPending(actor, {
        door: tool.door,
        action: tool.action ?? tool.name,
        ...draft,
      });
      touched.push(answer.confirmId);
      output = answer;
    } else if (tool.kind !== "confirm") {
      output = tool.output.parse(
        await tool.run(deps.services, actor, parsed.data, call),
      );
      touched.push(...(tool.touches?.(parsed.data, output) ?? []));
    }
    output = await toLearnerCodes(output, (ids) =>
      deps.codesFor(actor.id, ids),
    );
    // Elsewhere a text can be a lesson's: hiding part of it would spoil it.
    if (/^(?:comms_|team_|check_confirm$)/u.test(tool.door ?? ""))
      output = await scrubbed(output, (names) =>
        deps.codesOfUsernames(actor.id, names),
      );
  } catch (error) {
    if (error !== limited) await finish(outcomeOf(error));
    throw safeError(error);
  }
  await finish("ok");
  return tool.untrusted && via === "mcp"
    ? { note: VEO_AI_DATA_NOTE, data: output }
    : output;
}
