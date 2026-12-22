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

interface JsonStringToken {
  value: string;
  start: number;
  end: number;
}

interface LocatedKey {
  keyStart: number;
  keyEnd: number;
  anchor: string;
}

interface LocatedIssue {
  keyStart?: number;
  keyEnd?: number;
  anchor?: string;
  missing?: string;
}

function skipWhitespace(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && /\s/u.test(text[cursor]!)) cursor += 1;
  return cursor;
}

function readJsonString(text: string, index: number): JsonStringToken | null {
  if (text[index] !== '"') return null;
  let cursor = index + 1;
  while (cursor < text.length) {
    const character = text[cursor]!;
    if (character === "\\") {
      cursor += 2;
      continue;
    }
    if (character === '"') {
      const raw = text.slice(index, cursor + 1);
      try {
        const value = JSON.parse(raw) as unknown;
        if (typeof value !== "string") return null;
        return { value, start: index, end: cursor + 1 };
      } catch {
        return null;
      }
    }
    cursor += 1;
  }
  return null;
}

function skipJsonValue(text: string, index: number): number {
  const start = skipWhitespace(text, index);
  const character = text[start];
  if (character === '"') {
    return readJsonString(text, start)?.end ?? start;
  }
  if (character === "{" || character === "[") {
    let depth = 0;
    let cursor = start;
    while (cursor < text.length) {
      const current = text[cursor]!;
      if (current === '"') {
        const string = readJsonString(text, cursor);
        if (!string) return cursor;
        cursor = string.end;
        continue;
      }
      if (current === "{" || current === "[") depth += 1;
      else if (current === "}" || current === "]") {
        depth -= 1;
        if (depth === 0) return cursor + 1;
      }
      cursor += 1;
    }
    return cursor;
  }
  let cursor = start;
  while (cursor < text.length && !/[\s,}\]]/u.test(text[cursor]!)) {
    cursor += 1;
  }
  return cursor;
}

/**
 * Follows a JSON pointer through object properties. Matching decoded key
 * names while walking the actual structure keeps a token name that also
 * appears inside another value (or an escaped key) from moving the marker.
 * If a segment is absent, the last matched property is the anchor.
 */
function locateInObject(
  text: string,
  valueIndex: number,
  segments: readonly string[],
  segmentIndex: number,
  parent: LocatedIssue,
): LocatedIssue {
  const index = skipWhitespace(text, valueIndex);
  if (segments.length <= segmentIndex || text[index] !== "{") {
    return { ...parent, missing: segments[segmentIndex] };
  }
  // JSON.parse keeps the last of a repeated key, so the marker does too.
  let found: LocatedKey | null = null;
  let foundValueStart = 0;
  let cursor = index + 1;
  while (cursor < text.length) {
    cursor = skipWhitespace(text, cursor);
    const character = text[cursor];
    if (character === "}") break;
    if (character === ",") {
      cursor += 1;
      continue;
    }
    const key = readJsonString(text, cursor);
    if (!key) break;
    const colon = skipWhitespace(text, key.end);
    if (text[colon] !== ":") break;
    const valueStart = skipWhitespace(text, colon + 1);
    if (key.value === segments[segmentIndex]) {
      found = {
        keyStart: key.start,
        keyEnd: key.end,
        anchor: key.value,
      };
      foundValueStart = valueStart;
    }
    cursor = skipJsonValue(text, valueStart);
  }
  if (!found) return { ...parent, missing: segments[segmentIndex] };
  if (segmentIndex === segments.length - 1) return found;
  return locateInObject(
    text,
    foundValueStart,
    segments,
    segmentIndex + 1,
    found,
  );
}

/**
 * Turns the parser's JSON-pointer paths into Monaco markers. The document is
 * pretty-printed with one key per line, so following each path segment to its
 * quoted key puts a squiggle and a hover on the line the learner can fix.
 *
 * Root-level syntax issues (malformed JSON) are left to the JSON worker,
 * which knows the exact character where parsing stopped. A root-level
 * semantic issue has no worker marker, so it is anchored at 1:1.
 */
export function markersForIssues(
  model: monaco.editor.ITextModel,
  issues: readonly SettingsValidationIssue[],
): monaco.editor.IMarkerData[] {
  const text = model.getValue();
  const markers = new Map<string, monaco.editor.IMarkerData>();

  for (const issue of issues) {
    const segments = pointerSegments(issue.path);
    if (segments.length === 0) {
      // Malformed JSON is reported by the JSON worker, which has the exact
      // spot. A root-level semantic issue has no worker marker, so anchor it
      // at the start of the document with its original message.
      if (issue.kind === "syntax") continue;
      const identity = `1:1:${issue.message}`;
      if (markers.has(identity)) continue;
      markers.set(identity, {
        severity: monaco.MarkerSeverity.Error,
        message: issue.message,
        source: "settings.json",
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: Math.max(2, model.getLineMaxColumn(1)),
      });
      continue;
    }

    const located = locateInObject(
      text,
      skipWhitespace(text, 0),
      segments,
      0,
      {},
    );
    const keyIndex = located.keyStart;
    const anchor = located.anchor;
    const missing = located.missing;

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
          : start.column +
            (located.keyEnd === undefined
              ? JSON.stringify(anchor).length
              : located.keyEnd - keyIndex),
    });
  }

  return [...markers.values()];
}
