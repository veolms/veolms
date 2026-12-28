import type { MyServer } from "./my-server.ts";
import { sendFor, type RequestInput } from "./request-box.ts";
import type { StripModel } from "./strip-html.ts";

export const REFUSED =
  "Only a path on your own server can be sent, like /users, with a body under 20,000 characters.";

type Entry = RequestInput & {
  open?: boolean;
  reply?: string[];
  busy?: boolean;
};

/**
 * The strip's "Send a request" box without VS Code: what was typed per lab, and every
 * moment the learner's own server must stop. The glue only forwards events here.
 */
export function createRequestSession(deps: {
  server: Pick<MyServer, "state" | "start" | "stop" | "stopOn">;
  /** Sends and returns the reply as plain lines. */
  send(port: number, input: RequestInput): Promise<string[]>;
  changed(): void;
}) {
  const entries = new Map<string, Entry>();
  // Bumped when the account changes: a reply that was in flight belongs to the old one.
  let generation = 0;
  // After an account change the page on screen is the old account's: what it still sends (the typing debounce) is dropped until the box is drawn again.
  let stale = false;
  const entry = (k: string): Entry =>
    entries.get(k) ?? { method: "GET", path: "/", body: "" };
  const put = (k: string, e: Entry) => void entries.set(k, e);

  return {
    /** What the strip draws for this lab (the server fields only when it is this lab's). */
    view(labKey: string, node: boolean): NonNullable<StripModel["request"]> {
      stale = false;
      const e = entry(labKey);
      const st = deps.server.state();
      const mine = node && st.running && st.labKey === labKey;
      return {
        ...e,
        running: mine,
        ...(mine ? { listening: st.listening, port: st.port } : {}),
        note: st.note,
      };
    },
    draft(labKey: string, input: RequestInput, open?: boolean) {
      if (stale) return;
      put(labKey, {
        ...entry(labKey),
        ...input,
        open: open ?? entry(labKey).open,
      });
    },
    start: (lab: { labKey: string; folder: string; entry: string }) =>
      void deps.server.start(lab),
    stop: () => deps.server.stop(),
    async send(labKey: string, input: RequestInput | undefined) {
      const e = entry(labKey);
      if (e.busy) return;
      if (!input) {
        put(labKey, { ...e, reply: [REFUSED] });
        return deps.changed();
      }
      const st = deps.server.state();
      const port = st.labKey === labKey ? sendFor(st, input) : undefined;
      if (port === undefined) {
        put(labKey, { ...e, ...input, reply: ["Start your server first."] });
        return deps.changed();
      }
      const mine = generation;
      put(labKey, { ...e, ...input, reply: [], busy: true });
      deps.changed();
      const reply = await deps.send(port, input);
      if (mine !== generation) return;
      put(labKey, { ...entry(labKey), reply, busy: false });
      deps.changed();
    },
    check: () => deps.server.stopOn("check"),
    retarget: () => deps.server.stopOn("retarget"),
    leaveFocus: () => deps.server.stopOn("leaveFocus"),
    terminalClosed: () => deps.server.stopOn("terminalClosed"),
    accountChanged() {
      generation++;
      stale = true;
      entries.clear();
      deps.server.stop();
    },
  };
}
