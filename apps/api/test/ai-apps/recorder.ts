/**
 * Stands between an AI app and `/mcp`: passes everything on, and keeps each
 * tool call with the answer the app got. So a run is checked by what really
 * went over the line, whichever app it was.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedCall {
  /** The tool or door, like `courses_change`. */
  name: string;
  /** The action behind a door; null for a plain tool. */
  action: string | null;
  input: Record<string, unknown>;
  /** Where a cut answer went on. */
  from: number;
  isError: boolean;
  text: string;
}

interface Rpc {
  id?: string | number;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
  result?: { isError?: boolean; content?: { text?: string }[] };
  error?: { message?: string };
}

const PASSED_ON = [
  "accept",
  "authorization",
  "content-type",
  "mcp-protocol-version",
];

const messages = (body: string): Rpc[] => {
  try {
    const read = JSON.parse(body) as Rpc | Rpc[];
    return Array.isArray(read) ? read : [read];
  } catch {
    return [];
  }
};

function recorded(asked: Rpc, answers: Rpc[]): RecordedCall {
  const { action, input, from, ...rest } = asked.params?.arguments ?? {};
  const answer = answers.find((one) => one.id === asked.id);
  return {
    name: asked.params?.name ?? "",
    action: typeof action === "string" ? action : null,
    input:
      typeof action === "string"
        ? ((input ?? {}) as Record<string, unknown>)
        : rest,
    from: typeof from === "number" ? from : 0,
    isError: !answer?.result || answer.result.isError === true,
    text:
      answer?.result?.content?.map((part) => part.text ?? "").join("") ??
      answer?.error?.message ??
      "",
  };
}

export async function startRecorder(target: URL) {
  let calls: RecordedCall[] = [];
  const server = http.createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString("utf8");
      const headers = new Headers();
      for (const name of PASSED_ON) {
        const value = request.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const answer = await fetch(target, {
        method: request.method,
        headers,
        ...(request.method === "POST" ? { body } : {}),
      });
      const text = await answer.text();
      const answers = messages(text);
      for (const asked of messages(body))
        if (asked.method === "tools/call") calls.push(recorded(asked, answers));
      const type = answer.headers.get("content-type");
      response.writeHead(answer.status, type ? { "content-type": type } : {});
      response.end(text);
    })().catch((error: unknown) => {
      console.error("The recorder could not pass a call on:", error);
      response.writeHead(502).end();
    });
  });
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    /** The calls since the last time, and forgets them. */
    take(): RecordedCall[] {
      const taken = calls;
      calls = [];
      return taken;
    },
    close: () =>
      new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  };
}
