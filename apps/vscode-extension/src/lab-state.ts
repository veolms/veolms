import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { META_DIR } from "./lab-layout.ts";
import { placeFile, readIfExists } from "./local-fs.ts";

const hashes = z.record(z.string(), z.string());

/** What the extension remembers about one lab folder (a newer version in another editor may keep more there): `files` and `readOnly` are path -> sha256 of the text as last synced or written. */
const labStateSchema = z.object({
  site: z.string(),
  courseId: z.uuid(),
  // The contract allows a lab with no lesson.
  lessonId: z.string().nullable(),
  assignmentId: z.uuid(),
  versionId: z.string(),
  kind: z.enum(["function", "node"]),
  entry: z.string(),
  syncedAt: z.string().nullable(),
  files: hashes,
  readOnly: hashes,
  /** Whose work the folder holds; missing in a folder from an older version. */
  account: z.string().optional(),
});
export type LabState = z.infer<typeof labStateSchema>;

/** Whether a lab folder is for this account: one that names no owner, or nobody signed in, fits anyone. */
export const isFor = (state: LabState, account: string | undefined): boolean =>
  state.account === undefined ||
  account === undefined ||
  state.account === account;

export const LAB_STATE_FILE = "lab.json";

/** undefined when the file is missing, not JSON, or not a lab state. */
export async function readLabState(
  folder: string,
): Promise<LabState | undefined> {
  const text = await readIfExists(join(folder, META_DIR, LAB_STATE_FILE));
  if (text === undefined) return undefined;
  try {
    const parsed = labStateSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export async function writeLabState(
  folder: string,
  state: LabState,
): Promise<void> {
  const file = await placeFile(folder, [META_DIR, LAB_STATE_FILE]);
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}
