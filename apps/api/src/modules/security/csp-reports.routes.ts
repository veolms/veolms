import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createCspReportLog, parseCspReports } from "./csp-reports.ts";

/** Reports are small; a page that trips many rules sends a few KB. */
const REPORT_BODY_LIMIT = 64 * 1024;

const cspReportsRoutes: RoutePlugin = async (app) => {
  const record = createCspReportLog((violation) => {
    app.log.warn({ cspViolation: violation }, "Content Security Policy report");
  });

  // Browsers post reports as application/csp-report (report-uri) or
  // application/reports+json (Reporting API), never as application/json.
  app.addContentTypeParser(
    ["application/csp-report", "application/reports+json"],
    { parseAs: "string", bodyLimit: REPORT_BODY_LIMIT },
    (_request, body, done) => done(null, body),
  );

  app.post(
    "/security/csp-reports",
    {
      bodyLimit: REPORT_BODY_LIMIT,
      // Anyone can post here and it only writes to the log: a low cap per
      // address keeps it from flooding the log. A browser sends a handful
      // of reports per page at most.
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        operationId: "reportCspViolations",
        tags: ["Security"],
        summary: "Content Security Policy reports",
        description:
          "Browsers post what the website's Report-Only Content Security Policy would have blocked. Logged once per distinct violation; answers 204.",
        response: {
          204: z.undefined().describe("Report received."),
          429: errorResponse("Rate limit exceeded."),
        },
      },
    },
    async (request, reply) => {
      for (const violation of parseCspReports(request.body)) {
        record(violation);
      }
      return reply.code(204).send(undefined);
    },
  );
};

export default cspReportsRoutes;
