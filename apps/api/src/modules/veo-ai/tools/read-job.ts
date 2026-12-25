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
    permission: Permission;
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
      run: async (services: ToolServices, actor, input: In) =>
        spec.output.parse(
          await spec.read(services.readAs(actor), input, { services, actor }),
        ),
    });

/** `?a=1&b=2` of what was given; nothing for nothing. */
export function queryOf(values: Record<string, unknown>): string {
  const given = Object.entries(values).flatMap(([key, value]) =>
    value === undefined || value === null ? [] : [[key, String(value)]],
  );
  return given.length ? `?${new URLSearchParams(given).toString()}` : "";
}
