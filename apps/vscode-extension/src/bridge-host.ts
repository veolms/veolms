import { z } from "zod";

import type { EditorReadLabFilesResult } from "@veolms/contracts";

import { LabFilesError } from "./lab-read.ts";
import { OpenFileError } from "./open-file.ts";

/** What `editor:platform` answers. */
export interface PlatformInfo {
  name: "VSCODE" | "ANTIGRAVITY";
  version: string;
}

/** Antigravity is a VS Code fork; its `appName` says which one this is. */
export function platformOf(appName: string, version: string): PlatformInfo {
  return {
    name: /antigravity/i.test(appName) ? "ANTIGRAVITY" : "VSCODE",
    version,
  };
}

export interface BridgeHostDeps {
  platform(): PlatformInfo;
  openFile(path: unknown, content: unknown): Promise<void>;
  readLabFiles(assignmentId: string): Promise<EditorReadLabFilesResult>;
  /** The page's own count of checks passed; a `LabFilesError` message is passed on to the page. */
  labResult(assignmentId: string, passed: number, total: number): Promise<void>;
  /** Run the lab's entry file in a terminal. */
  runLab(assignmentId: string): Promise<void>;
}

const resultSchema = z.tuple([
  z.uuid(),
  z
    .strictObject({ passed: z.int().min(0), total: z.int().min(1) })
    .refine((r) => r.passed <= r.total),
]);

const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = "1";
/** Past this a message is not read at all (openFile's content is 256 KB at most). */
const MAX_MESSAGE_CHARS = 2_000_000;

/** The only things the extension offers a page. Nothing else is ever answered. */
const CAPABILITIES = [
  { path: "editor", kind: "namespace" },
  { path: "editor:labResult", kind: "function" },
  { path: "editor:openFile", kind: "function" },
  { path: "editor:platform", kind: "function" },
  { path: "editor:readLabFiles", kind: "function" },
  { path: "editor:runLab", kind: "function" },
] as const;

type Operation = "init" | "invoke" | "get" | "set";
const OPERATIONS = new Set<string>(["init", "invoke", "get", "set"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fail = (
  operation: Operation,
  id: string,
  code: string,
  message: string,
) =>
  JSON.stringify({
    type: "reply",
    operation,
    id,
    status: "error",
    error: { code, message },
  });

/**
 * The extension's side of the page's bridge (protocol v1 of
 * @veolms/webview-bridge). The page is untrusted: one JSON string in, one
 * out (or none for something that is not a request).
 */
export function createBridgeHost({
  platform,
  openFile,
  readLabFiles,
  labResult,
  runLab,
}: BridgeHostDeps) {
  let initialised = false;

  async function handle(raw: unknown): Promise<string | undefined> {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE_CHARS)
      return undefined;
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return undefined;
    }
    if (
      !isRecord(message) ||
      message["type"] !== "request" ||
      typeof message["id"] !== "string" ||
      message["id"] === "" ||
      typeof message["operation"] !== "string" ||
      !OPERATIONS.has(message["operation"])
    )
      return undefined;
    const id = message["id"];
    const operation = message["operation"] as Operation;
    const payload = isRecord(message["payload"]) ? message["payload"] : {};

    if (operation === "init") {
      if (message["protocolVersion"] !== PROTOCOL_VERSION)
        return fail(
          operation,
          id,
          "PROTOCOL_VERSION",
          "Unsupported protocol version.",
        );
      initialised = true;
      const sessionId =
        typeof payload["sessionId"] === "string" &&
        payload["sessionId"].length <= 100
          ? payload["sessionId"]
          : crypto.randomUUID();
      return JSON.stringify({
        type: "reply",
        operation,
        id,
        status: "success",
        result: {
          protocolVersion: PROTOCOL_VERSION,
          bridgeVersion: BRIDGE_VERSION,
          sessionId,
          capabilities: CAPABILITIES,
        },
      });
    }

    if (operation !== "invoke")
      return fail(operation, id, "UNSUPPORTED", "Not supported.");
    if (!initialised)
      return fail(operation, id, "NOT_INITIALISED", "Start the bridge first.");

    const path = payload["path"];
    const args = payload["args"];
    if (path === "editor:platform") {
      return JSON.stringify({
        type: "reply",
        operation,
        id,
        status: "success",
        result: { ...platform() },
      });
    }
    if (path === "editor:openFile") {
      if (
        !Array.isArray(args) ||
        args.length !== 2 ||
        typeof args[0] !== "string" ||
        typeof args[1] !== "string"
      )
        return fail(
          operation,
          id,
          "INVALID_ARGUMENTS",
          "Send a file name and its text.",
        );
      try {
        await openFile(args[0], args[1]);
      } catch (error) {
        return fail(
          operation,
          id,
          "OPEN_FILE_FAILED",
          // Only our own plain messages: another error may hold a local path.
          error instanceof OpenFileError
            ? error.message
            : "The file could not be saved.",
        );
      }
      return JSON.stringify({ type: "reply", operation, id, status: "ack" });
    }
    if (path === "editor:readLabFiles") {
      const lab =
        Array.isArray(args) && args.length === 1 ? args[0] : undefined;
      const parsed = z.uuid().safeParse(lab);
      if (!parsed.success)
        return fail(operation, id, "INVALID_ARGUMENTS", "Send a lab id.");
      try {
        const result = await readLabFiles(parsed.data);
        return JSON.stringify({
          type: "reply",
          operation,
          id,
          status: "success",
          result,
        });
      } catch (error) {
        return fail(
          operation,
          id,
          "READ_LAB_FILES_FAILED",
          // Only our own plain messages: another error may hold a local path.
          error instanceof LabFilesError
            ? error.message
            : "The lab's files could not be read.",
        );
      }
    }
    if (path === "editor:labResult") {
      const parsed = resultSchema.safeParse(args);
      if (!parsed.success)
        return fail(
          operation,
          id,
          "INVALID_ARGUMENTS",
          "Send a lab id and its checks passed and total.",
        );
      try {
        await labResult(
          parsed.data[0],
          parsed.data[1].passed,
          parsed.data[1].total,
        );
      } catch (error) {
        return fail(
          operation,
          id,
          "LAB_RESULT_FAILED",
          error instanceof LabFilesError
            ? error.message
            : "The result could not be saved.",
        );
      }
      return JSON.stringify({ type: "reply", operation, id, status: "ack" });
    }
    if (path === "editor:runLab") {
      const parsed = z.tuple([z.uuid()]).safeParse(args);
      if (!parsed.success)
        return fail(operation, id, "INVALID_ARGUMENTS", "Send a lab id.");
      try {
        await runLab(parsed.data[0]);
      } catch (error) {
        return fail(
          operation,
          id,
          "RUN_LAB_FAILED",
          error instanceof LabFilesError
            ? error.message
            : "The lab could not be run.",
        );
      }
      return JSON.stringify({ type: "reply", operation, id, status: "ack" });
    }
    return fail(operation, id, "UNKNOWN_PATH", "Not available.");
  }

  return { handle };
}
