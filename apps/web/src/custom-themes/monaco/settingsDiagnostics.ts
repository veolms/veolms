import * as monaco from "monaco-editor/editor/editor.api";

import type { SettingsValidationIssue } from "../settingsDocument";

/** Marks this feature's diagnostics so other Monaco owners stay independent. */
export const SETTINGS_MARKER_OWNER = "veolms-settings";

function pointerSegments(path: string): string[] {
  if (!path || path === "/") return [];
  return path
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
}

function findKey(
  text: string,
  key: string,
  fromIndex: number,
): number | undefined {
  const quoted = JSON.stringify(key);
  const index = text.indexOf(quoted, fromIndex);
  return index === -1 ? undefined : index;
}

/**
 * Turns the parser's JSON-pointer paths into Monaco markers. The document is
 * pretty-printed with one key per line, so following each path segment to its
 * quoted key puts a squiggle and a hover on the line the learner can fix.
 *
 * Root-level issues (malformed JSON) are left to the JSON worker, which knows
 * the exact character where parsing stopped.
 */
export function markersForIssues(
  model: monaco.editor.ITextModel,
  issues: readonly SettingsValidationIssue[],
): monaco.editor.IMarkerData[] {
  const text = model.getValue();
  const markers = new Map<string, monaco.editor.IMarkerData>();

  for (const issue of issues) {
    const segments = pointerSegments(issue.path);
    // Malformed JSON is reported by the JSON worker, which has the exact spot.
    if (segments.length === 0) continue;

    let searchFrom = 0;
    let keyIndex: number | undefined;
    let anchor: string | undefined;
    let missing: string | undefined;
    for (const segment of segments) {
      const found = findKey(text, segment, searchFrom);
      if (found === undefined) {
        missing = segment;
        break;
      }
      searchFrom = found + 1;
      keyIndex = found;
      anchor = segment;
    }

    // A missing property has no key to point at, so its parent key is the
    // most useful line (for example "dark" for an absent token). A wholly
    // absent section falls back to the first line. Naming the missing segment
    // in the message keeps each absent token identifiable when many are
    // reported at the same parent.
    const label = missing ?? segments[segments.length - 1];
    const start =
      keyIndex === undefined
        ? { lineNumber: 1, column: 1 }
        : model.getPositionAt(keyIndex);
    const message =
      missing === undefined
        ? `"${label}": ${issue.message}`
        : `"${label}": Missing required property.`;
    const identity = `${start.lineNumber}:${start.column}:${message}`;
    if (markers.has(identity)) continue;
    markers.set(identity, {
      severity: monaco.MarkerSeverity.Error,
      message,
      source: "settings.json",
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: start.lineNumber,
      endColumn:
        keyIndex === undefined || anchor === undefined
          ? 1
          : start.column + JSON.stringify(anchor).length,
    });
  }

  return [...markers.values()];
}
