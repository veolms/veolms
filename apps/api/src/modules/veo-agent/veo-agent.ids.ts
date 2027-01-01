import { createHash } from "node:crypto";

/** The same id for the same key: a chat message that is said only once. */
export const stableId = (key: string) => {
  const hex = createHash("sha1").update(key).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
