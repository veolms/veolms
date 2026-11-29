import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";

import { createCspReportLog, parseCspReports } from "./csp-reports.ts";

export function createCspReportsController(log: FastifyBaseLogger) {
  const record = createCspReportLog((violation) => {
    log.warn({ cspViolation: violation }, "Content Security Policy report");
  });

  async function report(request: FastifyRequest, reply: FastifyReply) {
    for (const violation of parseCspReports(request.body)) {
      record(violation);
    }
    return reply.code(204).send(undefined);
  }

  return { report };
}
