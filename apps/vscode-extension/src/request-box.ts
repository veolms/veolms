export type RequestInput = {
  method: "GET" | "POST";
  path: string;
  body: string;
  /** The code or the command to try, in a lab with no web server. */
  text?: string;
};

export type Reply =
  | {
      status: number;
      statusText: string;
      type: string;
      body: string;
      truncated: boolean;
      ms: number;
    }
  | { error: string };

const MAX_REPLY = 65_536;
const refused = "Only paths on your own server can be sent, like /users.";

// Far over what can be sent, so a refused Send finds the boxes' text still kept.
const MAX_TYPED = 1_000_000;

/** What is in the boxes, as typed. The page is untrusted: shape and size only. */
export function parseTyped(raw: unknown): RequestInput | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { method, path, body, text } = raw as Record<string, unknown>;
  if (method !== "GET" && method !== "POST") return undefined;
  if (typeof path !== "string" || path.length > MAX_TYPED) return undefined;
  if (typeof body !== "string" || body.length > MAX_TYPED) return undefined;
  if (text === undefined) return { method, path, body };
  return typeof text === "string" && text.length <= MAX_TYPED
    ? { method, path, body, text }
    : undefined;
}

/** What can be sent (a GET sends no body). The host check is requestUrl's. */
export function parseRequestInput(raw: unknown): RequestInput | undefined {
  const input = parseTyped(raw);
  if (!input?.path.startsWith("/") || input.path.length > 2000)
    return undefined;
  if (input.method === "POST" && input.body.length > 20_000) return undefined;
  if ((input.text?.length ?? 0) > 20_000) return undefined;
  return input;
}

/** The one address a request may go to: 127.0.0.1 on the learner's own port. */
export function requestUrl(port: number, path: string): URL | undefined {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined;
  // URL() silently strips CR/LF/tab, so refuse control characters first.
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.length > 2000 ||
    /[\u0000-\u001f\u007f]/.test(path)
  )
    return undefined;
  const base = `http://127.0.0.1:${port}`;
  try {
    const url = new URL(path, base);
    return url.origin === base && !url.username && !url.password
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

async function readCapped(res: Response) {
  const reader = res.body?.getReader();
  if (!reader) return { body: "", truncated: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_REPLY - size;
    if (value.length > room) {
      chunks.push(value.subarray(0, room));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.length;
  }
  return { body: Buffer.concat(chunks).toString("utf8"), truncated };
}

const isJson = (s: string) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

export async function sendRequest(
  deps: { fetch: typeof fetch; timeoutMs?: number },
  port: number,
  input: RequestInput,
): Promise<Reply> {
  const method = input?.method;
  const url =
    method === "GET" || method === "POST"
      ? requestUrl(port, input.path)
      : undefined;
  if (!url) return { error: refused };
  const timeoutMs = deps.timeoutMs ?? 5000;
  const t0 = Date.now();
  let reading = false;
  try {
    const hasBody = method === "POST" && input.body !== "";
    const res = await deps.fetch(url, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      ...(hasBody
        ? {
            body: input.body,
            headers: {
              "content-type": isJson(input.body)
                ? "application/json"
                : "text/plain",
            },
          }
        : {}),
    });
    reading = true;
    const { body, truncated } = await readCapped(res);
    return {
      status: res.status,
      statusText: res.statusText,
      type: res.headers.get("content-type") ?? "",
      body,
      truncated,
      ms: Date.now() - t0,
    };
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string } };
    if (err.name === "TimeoutError" || err.name === "AbortError")
      return { error: "No reply within 5 seconds." };
    if (err.cause?.code === "ECONNREFUSED")
      return {
        error: `Nothing is answering on port ${port}. Start your server first.`,
      };
    return {
      error: reading
        ? "Your server stopped in the middle of its reply."
        : "Your server could not be reached.",
    };
  }
}

/** Plain lines; the strip escapes them. */
export function replyLines(reply: Reply): string[] {
  if ("error" in reply) return [reply.error];
  const body = isJson(reply.body)
    ? JSON.stringify(JSON.parse(reply.body), null, 2)
    : reply.body;
  return [
    `${reply.status} ${reply.statusText} · ${reply.ms} ms`,
    body,
    ...(reply.truncated ? ["(The reply was cut at 64 KB.)"] : []),
  ];
}

/** The port to send to, or undefined when there is nothing to send to. */
export function sendFor(
  state: { running: boolean; port?: number },
  input: RequestInput | undefined,
): number | undefined {
  return state.running && state.port !== undefined && input
    ? state.port
    : undefined;
}
