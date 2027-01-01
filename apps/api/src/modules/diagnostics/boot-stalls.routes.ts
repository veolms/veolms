import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { acceptTextJsonBody } from "../../lib/text-json-body.ts";

/**
 * Pages whose app never started.
 *
 * The website's head watchdog (apps/web/src/bootstrap/bootWatchdog.ts) posts
 * here when a page has been shown for several seconds and the app's start
 * files have still not all arrived, just before it reloads the page (or, the
 * second time, tells the visitor). What was still on its way names the cause:
 * one start file, the offline worker, or the connection. Only logged: counted
 * from the logs, by phone and by file.
 *
 * Sent with `navigator.sendBeacon`, a `text/plain` body (no preflight), so
 * only from the site itself (acceptTextJsonBody checks the Origin), and
 * without a session: a page that never started has not checked one.
 */
const REPORT_BODY_LIMIT = 16 * 1024;

const shortText = (max: number) => z.string().max(max);

const bootStallSchema = z.object({
  path: shortText(300).optional(),
  waitedMs: z.number().nonnegative().max(86_400_000).optional(),
  sinceOpenMs: z.number().nonnegative().max(86_400_000).optional(),
  retry: z.boolean().optional(),
  readyState: shortText(20).optional(),
  routerManifest: z.boolean().optional(),
  routeModules: z.boolean().optional(),
  worker: shortText(30).optional(),
  page: shortText(100).optional(),
  files: z.number().int().nonnegative().max(100_000).optional(),
  missing: z.array(shortText(300)).max(30).optional(),
  slowest: z.array(shortText(400)).max(8).optional(),
  connection: shortText(40).optional(),
  ua: shortText(200).optional(),
});

/** Addresses are kept to their path: a query can carry tokens. */
function withoutQuery(address: string | undefined): string | undefined {
  return address?.split(/[?#]/u)[0];
}

const bootStallsRoutes: RoutePlugin = async (app) => {
  app.post(
    "/diagnostics/boot-stalls",
    {
      bodyLimit: REPORT_BODY_LIMIT,
      preValidation: acceptTextJsonBody,
      // Anyone can post here and it only writes to the log. A page sends at
      // most two (the stall and, after its reload, a second one).
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        operationId: "reportBootStall",
        tags: ["Diagnostics"],
        summary: "A page whose app never started",
        description:
          "The website posts what was still loading when its app had not started after several seconds on screen, before it reloads the page. Logged; answers 204.",
        body: bootStallSchema,
        response: {
          204: z.undefined().describe("Report received."),
          429: errorResponse("Rate limit exceeded."),
        },
      },
    },
    async (request, reply) => {
      const report = request.body as z.infer<typeof bootStallSchema>;
      request.log.warn(
        {
          bootStall: {
            ...report,
            path: withoutQuery(report.path),
            missing: report.missing?.map((file) => withoutQuery(file) ?? ""),
            slowest: report.slowest?.map((file) => withoutQuery(file) ?? ""),
          },
        },
        "Page whose app never started",
      );
      return reply.code(204).send(undefined);
    },
  );
};

export default bootStallsRoutes;
