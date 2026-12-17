import type { NativeEndpoint, NativeMessageHandler } from "./types.d.ts";
import { safelyDispatchHandlers } from "./utils.ts";

/** Tags every message of this channel, so other `postMessage` traffic is never mistaken for it. */
const CHANNEL = "veolms-editor";
/** The address scheme of the VS Code (and Antigravity) webview that frames the page. */
const PANEL_SCHEME = "vscode-webview:";

const embedDecisions = new WeakMap<Window, boolean>();
const pairedOrigins = new WeakMap<Window, string>();

/** The panel's VS Code theme: its kind and the computed `--vscode-*` values. */
export interface EditorTheme {
  kind: string;
  vars: Record<string, string>;
}
type EditorThemeListener = (theme: EditorTheme) => void;
const lastThemes = new WeakMap<Window, EditorTheme>();
const themeListeners = new WeakMap<Window, Set<EditorThemeListener>>();

function parseTheme(data: unknown): EditorTheme | undefined {
  if (data === null || typeof data !== "object") return undefined;
  const { kind, vars } = data as Record<string, unknown>;
  if (
    typeof kind !== "string" ||
    vars === null ||
    typeof vars !== "object" ||
    Array.isArray(vars) ||
    !Object.values(vars).every((value) => typeof value === "string")
  ) {
    return undefined;
  }
  return { kind, vars: { ...(vars as Record<string, string>) } };
}

/**
 * Listens for the panel's theme (`theme` messages). A listener added late
 * gets the last theme at once. Returns the unsubscribe function.
 */
export function onEditorTheme(
  listener: EditorThemeListener,
  win: Window | undefined = typeof window === "undefined" ? undefined : window,
): () => void {
  if (!win) return () => {};
  let listeners = themeListeners.get(win);
  if (!listeners) themeListeners.set(win, (listeners = new Set()));
  listeners.add(listener);
  const last = lastThemes.get(win);
  if (last) listener(last);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether the page is the extension's frame: framed (`window.parent` is not the
 * window) and opened with `?embed=editor`. Decided the first time it is asked
 * for a window (at boot) and kept: the frame navigates inside itself, and a
 * later address without the param must not turn the editor off.
 */
export function isEditorEmbed(
  win: Window | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  if (!win) {
    return false;
  }
  let embedded = embedDecisions.get(win);
  if (embedded === undefined) {
    embedded =
      win.parent !== win &&
      new URLSearchParams(win.location.search).get("embed") === "editor";
    embedDecisions.set(win, embedded);
  }
  return embedded;
}

function isPanelOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === PANEL_SCHEME && url.host !== "";
  } catch {
    return false;
  }
}

/**
 * Endpoint for a page framed by the editor extension's panel. Messages travel
 * as `{ channel: "veolms-editor", type, data? }` over `window.parent.postMessage`:
 *
 * - `hello` (panel to page): the panel announces itself; the page records the
 *   panel's origin from it and answers `ready`. The panel repeats `hello`
 *   until it sees `ready`, so a page that starts late still gets one.
 * - `ready` (page to panel): the answer to `hello`.
 * - `theme` (panel to page): the learner's VS Code colours; see `onEditorTheme`.
 * - `message` (both ways): one bridge protocol message, `data` its JSON string.
 *
 * Only messages whose source is `window.parent` and whose origin has the
 * `vscode-webview:` scheme are accepted, and once an origin is recorded only
 * that one. Every outgoing message names that origin as its target, never `*`;
 * until it is known, outgoing messages wait.
 */
export class EditorEndpoint implements NativeEndpoint {
  public readonly name: string;
  public readonly platform = "editor" as const;

  private readonly listeners = new Set<NativeMessageHandler>();
  private readonly pending: string[] = [];
  // `#` fields stay out of `for...in`: React's dev logging walks props and
  // would read `window.parent`, which throws inside the panel (cross-origin).
  readonly #win: Window;
  readonly #onWindowMessage: (event: MessageEvent) => void;
  private isDisposed = false;

  constructor(name: string, win: Window = window) {
    this.name = name;
    this.#win = win;
    this.#onWindowMessage = (event) => this.receive(event);
    win.addEventListener("message", this.#onWindowMessage);
  }

  public static isAvailable(win?: Window): boolean {
    return isEditorEmbed(win);
  }

  private receive(event: MessageEvent): void {
    if (this.isDisposed || event.source !== this.#win.parent) {
      return;
    }
    const origin = pairedOrigins.get(this.#win);
    if (
      origin === undefined
        ? !isPanelOrigin(event.origin)
        : event.origin !== origin
    ) {
      return;
    }
    const data: unknown = event.data;
    if (
      data === null ||
      typeof data !== "object" ||
      (data as Record<string, unknown>)["channel"] !== CHANNEL
    ) {
      return;
    }
    const { type, data: payload } = data as Record<string, unknown>;

    if (type === "hello") {
      if (origin === undefined) {
        pairedOrigins.set(this.#win, event.origin);
      }
      this.send({ channel: CHANNEL, type: "ready" });
      for (const message of this.pending.splice(0)) {
        this.send({ channel: CHANNEL, type: "message", data: message });
      }
    } else if (type === "theme" && origin !== undefined) {
      const theme = parseTheme(payload);
      if (theme) {
        lastThemes.set(this.#win, theme);
        for (const listener of [...(themeListeners.get(this.#win) ?? [])]) {
          listener(theme);
        }
      }
    } else if (type === "message" && origin !== undefined) {
      if (typeof payload === "string") {
        safelyDispatchHandlers(this.listeners, payload);
      }
    }
  }

  private send(envelope: object): void {
    const origin = pairedOrigins.get(this.#win);
    if (origin !== undefined) {
      this.#win.parent.postMessage(envelope, origin);
    }
  }

  public postMessage(message: string): void {
    if (this.isDisposed) {
      throw new Error(`Editor endpoint "${this.name}" is disposed.`);
    }
    if (pairedOrigins.has(this.#win)) {
      this.send({ channel: CHANNEL, type: "message", data: message });
    } else {
      this.pending.push(message);
    }
  }

  public onMessage(handler: NativeMessageHandler): () => void {
    if (this.isDisposed) {
      return () => {};
    }
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.#win.removeEventListener("message", this.#onWindowMessage);
    this.listeners.clear();
    this.pending.length = 0;
  }
}
