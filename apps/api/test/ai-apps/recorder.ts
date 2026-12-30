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
  /** What the app was told. */
  text: string;
  /** What our server said, where a shape changed it. */
  serverSaid?: string;
}

export interface Rpc {
  jsonrpc?: "2.0";
  id?: string | number;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
  result?: {
    isError?: boolean;
    content?: { type?: string; text?: string }[];
    [other: string]: unknown;
  };
  error?: { message?: string };
}

/** Changes what an app sees of us: used by the benchmark. */
export interface Shape {
  /** What goes on to the server, or at once the answer. */
  ask(asked: Rpc): { pass: Rpc } | { answer: Rpc };
  /** What the app gets of the server's answer. */
  answer(asked: Rpc, answer: Rpc): Rpc;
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

const textOf = (answer: Rpc | undefined) =>
  answer?.result?.content?.map((part) => part.text ?? "").join("") ??
  answer?.error?.message ??
  "";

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
    text: textOf(answer),
  };
}

export async function startRecorder(target: URL, shape?: Shape) {
  let calls: RecordedCall[] = [];
  const running = new Set<Promise<void>>();
  const server = http.createServer((request, response) => {
    const work = (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString("utf8");
      const headers = new Headers();
      for (const name of PASSED_ON) {
        const value = request.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const send = async (what: string) =>
        await fetch(target, {
          method: request.method,
          headers,
          ...(request.method === "POST" ? { body: what } : {}),
        });
      const [first] = messages(body);
      if (shape && first) {
        const step = shape.ask(first);
        let said: Rpc | undefined;
        if ("pass" in step) {
          const answer = await send(JSON.stringify(step.pass));
          [said] = messages(await answer.text());
          // A note without an answer, or a refusal at the door.
          if (!said || !answer.ok) {
            response.writeHead(answer.status);
            response.end(said && JSON.stringify(said));
            return;
          }
        }
        const told =
          "answer" in step ? step.answer : shape.answer(first, said!);
        if (first.method === "tools/call")
          calls.push({
            ...recorded(first, [told]),
            ...(said ? { serverSaid: textOf(said) } : {}),
          });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(told));
        return;
      }
      const answer = await send(body);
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
    running.add(work);
    void work.finally(() => running.delete(work));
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
    /** Waits for what was passed on already: it can still change something. */
    close: async () => {
      await new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      });
      await Promise.all(running);
    },
  };
}
