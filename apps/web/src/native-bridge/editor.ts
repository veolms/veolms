import type { EditorReadLabFilesResult } from "@veolms/contracts";
import { getBridgeClient } from "@veolms/react-webview-bridge";

import { NATIVE_BRIDGE_NAME, NATIVE_BRIDGE_OPTIONS } from "./nativeBridge";

/** Which editor hosts the page: VS Code or its fork Antigravity. */
export interface EditorPlatformInfo {
  name: "VSCODE" | "ANTIGRAVITY";
  /** The editor's version, e.g. "1.96.0". */
  version: string;
}

/**
 * What the VS Code extension's panel offers the page it frames. The extension
 * is the native side here, and answers the same bridge protocol as the
 * Android and iOS apps (`editor:openFile`, `editor:platform`).
 */
interface EditorBridgeContract {
  editor: {
    /** Opens `content` as a file named `path` in a new editor tab. */
    openFile(path: string, content: string): Promise<void>;
    platform(): Promise<EditorPlatformInfo>;
    /** The learner's local files of the lab (editable ones; see Task 8). */
    readLabFiles(assignmentId: string): Promise<EditorReadLabFilesResult>;
    /** Runs the lab in the editor's terminal (the "Run" button). */
    runLab(assignmentId: string): Promise<void>;
    /** Tells the editor how the lab's checks went, for its list and status bar. */
    labResult(
      assignmentId: string,
      result: { passed: number; total: number },
    ): Promise<void>;
  };
}

const client = getBridgeClient<EditorBridgeContract>(NATIVE_BRIDGE_NAME, {
  options: NATIVE_BRIDGE_OPTIONS,
  unavailable: "null",
});

/**
 * The editor the page runs in, typed. Like `nativeBridge`, each call resolves
 * `null` outside the editor's panel (a plain browser, an Android or iOS app,
 * the server) or when the extension lacks that function, and rejects only on
 * a real failure of the connection or the call.
 */
export const editor = client.editor;
