import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { OpenFileError } from "./local-fs.ts";

/** `<home>/<name>`, made if missing. A folder already there is used as it is. */
export async function makePracticeFolder(
  home: string,
  name: string,
): Promise<string> {
  const folder = join(home, name);
  try {
    await mkdir(folder, { recursive: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new OpenFileError(
      `There is already a file called ${name} in your home folder. Choose another folder.`,
    );
  }
  return folder;
}
