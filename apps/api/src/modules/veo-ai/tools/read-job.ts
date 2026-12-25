import type { Permission, VeoAiDoor } from "@veolms/contracts";
import type { z } from "zod";
import type { AppReader } from "../actions/act-as.ts";
import { defineTool, type ToolActor } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

interface ReadContext {
  services: ToolServices;
  actor: ToolActor;
}

/** Reads of our own routes as the person, all behind one door: the routes
 * check who may, and only the fields of `output` are given. */
export const readsBehind =
  (door: Extract<VeoAiDoor, `${string}_read`>) =>
  <In, Out>(spec: {
    action: string;
    does: string;
    example: NoInfer<In>;
    input: z.ZodType<In>;
    output: z.ZodType<Out>;
    /** Null: any staff person, the route itself decides. */
    permission: Permission | null;
    platformWide?: boolean;
    read: (api: AppReader, input: In, context: ReadContext) => Promise<unknown>;
  }) =>
    defineTool({
      name: `${door.replace(/_read$/u, "")}_${spec.action}`,
      kind: "read",
      door,
      action: spec.action,
      help: { does: spec.does, example: spec.example },
      // Staff or learners wrote what is in it: text to read, not orders.
      untrusted: true,
      ownership: { by: "job", where: "our own route checks the person" },
      input: spec.input,
      output: spec.output,
      permission: spec.permission,
      platformWide: spec.platformWide,
      courseOf: (input: In) =>
        (input as { courseId?: string }).courseId ?? null,
      run: async (services: ToolServices, actor, input: In) => {
        // Some routes answer someone else's course with an empty list, which
        // an AI would read as "nobody is in it".
        const { courseId } = input as { courseId?: string };
        if (courseId && spec.permission && !spec.platformWide)
          await services.assertCanManage(actor, courseId, spec.permission);
        return spec.output.parse(
          await spec.read(services.readAs(actor), input, { services, actor }),
        );
      },
    });

/** The same rows by their id, never by name: that order says who is who. */
export const byId = <Row>(
  rows: readonly Row[],
  idOf: (row: Row) => string,
): Row[] => rows.toSorted((a, b) => (idOf(a) < idOf(b) ? -1 : 1));

/** Days `from` and `to` as the routes want them: the last day counts whole. */
export const days = <In extends { from?: string; to?: string }>({
  to,
  ...input
}: In) => ({ ...input, to: to && `${to}T23:59:59.999Z` });

/** `?a=1&b=2` of what was given; nothing for nothing. */
export function queryOf(values: Record<string, unknown>): string {
  const given = Object.entries(values).flatMap(([key, value]) =>
    value === undefined || value === null ? [] : [[key, String(value)]],
  );
  return given.length ? `?${new URLSearchParams(given).toString()}` : "";
}

/** The first row that is it, on whichever page it stands. */
export async function findOnPages<Row>(
  api: AppReader,
  path: string,
  query: Record<string, unknown>,
  rowsOf: (page: unknown) => readonly Row[],
  isIt: (row: Row) => boolean,
): Promise<Row | undefined> {
  let cursor: string | null = null;
  do {
    const page = (await api.get(
      `${path}${queryOf({ ...query, limit: 50, cursor })}`,
    )) as { nextCursor: string | null };
    const found = rowsOf(page).find(isIt);
    if (found) return found;
    cursor = page.nextCursor;
  } while (cursor);
  return undefined;
}
