import { isEditorEmbed } from "@veolms/webview-bridge";
import { useSyncExternalStore } from "react";

// Decided when the app boots, before any client navigation can drop the
// `embed=editor` param: the frame document never reloads while it moves
// between pages, so this one answer holds until it is closed.
if (typeof window !== "undefined") isEditorEmbed();

const subscribe = () => () => {};

/**
 * Whether the page is the VS Code extension's panel (`?embed=editor` inside a
 * frame): the shell then shows no header, footer or navigation. Always false
 * on the server and while the page hydrates.
 */
export function useEmbedMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isEditorEmbed(),
    () => false,
  );
}
