import type { FastifyRequest } from "fastify";

/**
 * How a request is written to the log. Fastify's own line carries the full
 * `req.url`, and on a Google sign-in return that is
 * `?code=<one-time code>&state=<sealed state>`: whoever reads the log could
 * redeem it. The line therefore carries the path only, never the query
 * string. Method, host and address are kept as the default writes them.
 */
/** The path of a request URL: everything before the first "?" or "#". */
export function pathOnly(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const end = url.search(/[?#]/u);
  return end === -1 ? url : url.slice(0, end);
}

export function serializeRequest(req: FastifyRequest) {
  const header = req.headers?.["accept-version"];
  const version = Array.isArray(header) ? header[0] : header;
  return {
    method: req.method,
    url: pathOnly(req.url),
    version,
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket ? req.socket.remotePort : undefined,
  };
}

export const requestLogSerializers = { req: serializeRequest };
