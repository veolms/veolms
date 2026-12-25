import {
  checkConfirmInputSchema,
  checkConfirmOutputSchema,
  whoamiInputSchema,
  whoamiOutputSchema,
} from "@veolms/contracts";
import { MCP_GUIDE } from "../mcp/doors.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

/** Who the AI app works for, and what it may use. */
export const whoami = defineTool({
  name: "whoami",
  kind: "read",
  untrusted: false,
  door: "whoami",
  ownership: { by: "none", why: "the person's own name and rights" },
  input: whoamiInputSchema,
  output: whoamiOutputSchema,
  permission: null,
  courseOf: () => null,
  run: async (services: ToolServices, actor) => ({
    ...(await services.staffCard(actor)),
    roles: [...actor.roles],
    guide: MCP_GUIDE,
  }),
});

const WHY_ON_PAGE =
  "It did not work, or not all of it. The reason is on the page in ProCodrr: ask the person, and read how things stand before you ask again.";

/** How the person's waiting requests stand, in the chat's own words. */
export const checkConfirm = defineTool({
  name: "check_confirm",
  kind: "read",
  untrusted: true,
  door: "check_confirm",
  ownership: { by: "service", where: "pending-actions.service.ts:get" },
  input: checkConfirmInputSchema,
  output: checkConfirmOutputSchema,
  permission: null,
  courseOf: () => null,
  run: async (services: ToolServices, actor, input) => {
    const rows = input.confirmId
      ? [await services.pendingActions.get(actor, input.confirmId)]
      : await services.pendingActions.listOpen(actor);
    return {
      requests: rows.map((row) => ({
        confirmId: row.id,
        action: row.action,
        state: row.state,
        summary: row.chat_summary,
        id: row.result?.id,
        // Its words can be the payment provider's or name a learner.
        error: row.result?.error && WHY_ON_PAGE,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
      })),
    };
  },
});
