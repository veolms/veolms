import crypto from "node:crypto";
import {
  pendingActionDraftSchema,
  veoAiActionDoneSchema,
  type publishCodingExerciseRequestSchema,
  type PendingActionDraft,
  type Permission,
  type VeoAiDoor,
} from "@veolms/contracts";
import type { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import type { ToolActor, ToolDefinition } from "../tools/registry.ts";
import {
  UPLOAD_ADDRESS_MINUTES,
  type ReadToolServices,
  type ToolServices,
} from "../tools/tool-services.ts";
import type { AppReader, Call } from "./act-as.ts";

type Json =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly Json[]
  | { readonly [key: string]: Json };

/** The thing an action touches, as it is right now. */
export interface Look {
  /** What will happen, for the chat: no learner names, only codes. */
  says: string;
  /** The same with real names, for our own page; `says` when left out. */
  page?: string;
  /** Learners can see it. */
  live?: boolean;
  /** What the action changes, as it is now; with `after`, also what else must
   * stay the same until the click. */
  before?: Record<string, Json>;
  /** What it will be, when the calls' own fields do not say it. */
  after?: Record<string, Json>;
  /** Told on the page, and not part of what must stay the same. */
  warning?: string;
  /** The version the calls must send back; not part of what was shown. */
  version?: number;
  /** Our own id of the learner or thing the calls are about. Never shown: a
   * code or a name stands for it. */
  subject?: string;
  /** A second one, like the learner a helper account goes to. */
  object?: string;
  /** The stored files it names, by size and mark; filled in by `lookWith`. */
  files?: Record<string, string>;
  /** A lab whose tests the person's browser runs before the click counts. */
  runs?: { labId: string; suiteHash: string };
}

/** What the author's browser found when it ran a lab's tests. */
export type LabRun = z.infer<typeof publishCodingExerciseRequestSchema>;

/** What `look` may read with. */
export interface LookContext {
  api: AppReader;
  actor: ToolActor;
  services: ReadToolServices;
}

/**
 * One thing an AI app may change: how it looks now, and the calls to our own
 * routes that do it. `change` runs at once; `confirm` always waits for the
 * person's click; `live` waits only when learners can see the thing.
 */
export interface ActionSpec<In> {
  door: VeoAiDoor;
  action: string;
  does: string;
  example: In;
  input: z.ZodType<In>;
  /** Null: any staff person, the route itself decides. */
  permission: Permission | null;
  platformWide?: boolean;
  mode: "change" | "confirm" | "live";
  /** Confirm asks again for proof of the person: money, access and what
   * cannot be undone. */
  proof?: boolean;
  /** It only takes something away, so a file sent a moment ago is no risk. */
  removes?: boolean;
  perDay?: { limit: number; by: "person" | "course" };
  look: (context: LookContext, input: In) => Promise<Look>;
  /** `labRun`: what the browser found, at the click of an action that `runs`
   * a lab. */
  calls: (input: In, look: Look, labRun?: LabRun) => Call[] | Promise<Call[]>;
  /** What the AI gets back; without these, only that it is done and the id
   * of what was made. A confirmed action never answers more than that. */
  answer?: (answers: readonly unknown[]) => unknown;
  /** Why a confirmed action did not work though every route said yes; for the
   * person's own page. */
  failure?: (answers: readonly unknown[]) => string | undefined;
  output?: z.ZodType;
  /** The answer holds text of others: it is given as data. */
  untrusted?: boolean;
  /** What takes it back, from the answers of the calls that were done. */
  undo?: (input: In, answers: readonly unknown[]) => Call[];
}

/** `courses_change` + `edit_course` is `courses_edit_course`. */
const nameOf = (spec: { door: VeoAiDoor; action: string }) =>
  `${spec.door.replace(/_change$/u, "")}_${spec.action}`;

const courseIdOf = (input: unknown): string | null =>
  (input as { courseId?: string }).courseId ?? null;

export const contextFor = (
  services: ReadToolServices,
  actor: ToolActor,
): LookContext => ({ api: services.readAs(actor), actor, services });

/** Same content, same text: keys in order, absent keys left out. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, inner]) => inner !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`)
      .join()}}`;
  return JSON.stringify(value ?? null);
}

/** The fingerprint a Confirm click compares: what the person was shown. */
export const stampOf = ({
  says,
  page,
  live,
  before,
  subject,
  object,
  files,
}: Look): string =>
  crypto
    .createHash("sha256")
    .update(
      canonical({
        says,
        page,
        live: live ?? false,
        before,
        subject,
        object,
        files,
      }),
    )
    .digest("hex");

/** What our page shows line by line: each field that changes, and with them
 * the currency: a price without it would not say what it is. */
export function changesOf(look: Look, calls: readonly Call[]) {
  const before = look.before ?? {};
  const after =
    look.after ??
    Object.fromEntries(
      calls
        .flatMap((call) => Object.entries(call.body ?? {}))
        .filter(([key]) => key !== "version" && !key.startsWith("expected")),
    );
  const fields = Object.keys(after).length ? after : before;
  const lines = Object.keys(fields).map((field) => ({
    field,
    before: before[field] ?? null,
    after: after[field] ?? null,
  }));
  const changes = (line: (typeof lines)[number]) =>
    canonical(line.before) !== canonical(line.after);
  return lines.some(changes)
    ? lines.filter((line) => line.field === "currency" || changes(line))
    : [];
}

const doneWith = (answers: readonly unknown[]) => {
  const { id } = (answers.at(-1) ?? {}) as { id?: unknown };
  return {
    done: true as const,
    ...(typeof id === "string" ? { id } : {}),
  };
};

/** Never ends inside an emoji: Postgres refuses half a character. */
const shorten = (text: string, length: number) =>
  text.length > length
    ? `${text.slice(0, length - 1).replace(/\p{Cs}$/u, "")}…`
    : text;

function draftOf<In>(
  spec: ActionSpec<In>,
  input: In,
  look: Look,
): PendingActionDraft {
  return {
    courseId: courseIdOf(input),
    input: input as Record<string, unknown>,
    stamp: stampOf(look),
    summary: shorten(look.says, 500),
    pageSummary: shorten(look.page ?? look.says, 4000),
    proof: spec.proof ?? false,
  };
}

/** Every id in it, whatever its field is called or its letters' case. */
const idsIn = (value: unknown): string[] =>
  JSON.stringify(value)
    .toLowerCase()
    .match(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gu) ?? [];

/** The look that a Confirm is about, with the files as they are stored now: a
 * file replaced after the ask makes it another request. */
export async function withFiles<In>(
  spec: Pick<ActionSpec<In>, "removes">,
  { storedFiles }: ReadToolServices,
  input: In,
  look: Look,
): Promise<Look> {
  if (spec.removes) return look;
  const files = await storedFiles(idsIn([input, look.before, look.after]));
  return Object.keys(files).length ? { ...look, files } : look;
}

/** Refused while the app could still send another file to the same address:
 * the person would confirm one file and learners would get the other. */
async function filesAreFinal(
  { justSent }: ReadToolServices,
  actor: ToolActor,
  shown: unknown,
): Promise<void> {
  const names = await justSent(idsIn(shown), actor.id);
  if (names.length)
    throw new AppError(
      409,
      "FILE_JUST_SENT",
      `Still being sent, or sent only a moment ago: ${names.join(", ")}. Finish with upload_done and ask again in ${UPLOAD_ADDRESS_MINUTES} minutes; until then it could still be replaced.`,
    );
}

/** A change gets the services that write; a confirm job only looks. */
type ActionJob<In> =
  | (ToolDefinition<In, unknown, ToolServices> & { kind: "change" })
  | (ToolDefinition<In, PendingActionDraft, ReadToolServices> & {
      kind: "confirm";
    });

/** An action as a job of the registry: checked, limited and audited there. */
export function defineAction<In>(spec: ActionSpec<In>): ActionJob<In> {
  const lookNow = (
    services: ReadToolServices,
    actor: ToolActor,
    input: In,
  ): Promise<Look> => spec.look(contextFor(services, actor), input);
  /** The request to confirm. The calls are built too: one that cannot run is
   * refused now, not at the click. */
  const draft = async (
    services: ReadToolServices,
    actor: ToolActor,
    input: In,
    look: Look,
  ) => {
    await spec.calls(input, look);
    if (!spec.removes)
      await filesAreFinal(services, actor, [input, look.before, look.after]);
    return draftOf(spec, input, await withFiles(spec, services, input, look));
  };
  const common = {
    name: nameOf(spec),
    door: spec.door,
    action: spec.action,
    help: { does: spec.does, example: spec.example },
    // The registry checks a named course, and the routes check it all.
    ownership:
      courseIdOf(spec.example) === null
        ? ({ by: "job", where: "our own routes check the person" } as const)
        : ({ by: "registry" } as const),
    untrusted: spec.untrusted ?? false,
    input: spec.input,
    permission: spec.permission,
    platformWide: spec.platformWide,
    perDay: spec.perDay,
    spec,
    courseOf: courseIdOf,
  };
  if (spec.mode === "confirm")
    return {
      ...common,
      kind: "confirm",
      output: pendingActionDraftSchema,
      run: async (services, actor, input) =>
        await draft(
          services,
          actor,
          input,
          await lookNow(services, actor, input),
        ),
    };
  return {
    ...common,
    kind: "change",
    output: spec.output ?? veoAiActionDoneSchema,
    touches: (_input, output) => {
      const { id, mediaId } = output as { id?: string; mediaId?: string };
      return [id, mediaId].filter((one) => one !== undefined);
    },
    asks:
      spec.mode === "live"
        ? async (services, actor, input) => {
            const look = await lookNow(services, actor, input);
            return look.live ? await draft(services, actor, input, look) : null;
          }
        : undefined,
    run: async (services, actor, input) => {
      const look = await lookNow(services, actor, input);
      if (spec.mode === "live" && look.live)
        throw new AppError(
          409,
          "CONFIRM_NEEDED",
          "Learners can see this now. Ask again, and it waits for a Confirm.",
        );
      const calls = await spec.calls(input, look);
      const api = services.actAs(actor);
      const answers: unknown[] = [];
      for (const call of calls) answers.push(await api.send(call));
      return spec.answer?.(answers) ?? doneWith(answers);
    },
  };
}
