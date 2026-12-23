import { isCursorUuid } from "../../lib/keyset.ts";

/** A list's place: the last row's time and ID. */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id])).toString(
    "base64url",
  );
}

/** Null (the first page) for no cursor or one we did not make. */
export function decodeCursor(
  cursor: string | undefined,
): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as [string, string];
    const date = new Date(at);
    return Number.isNaN(date.getTime()) || !isCursorUuid(id)
      ? null
      : { at: date, id };
  } catch {
    return null;
  }
}
