import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { OpenFileError } from "./local-fs.ts";

export const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** `<home>/<name>`, made if missing. A folder already there is used as it is. */
export async function makePracticeFolder(
  home: string,
  name: string,
): Promise<string> {
  const folder = join(home, name);
  try {
    await mkdir(folder, { recursive: true });
  } catch (error) {
    throw new OpenFileError(
      (error as NodeJS.ErrnoException).code === "EEXIST"
        ? `There is already a file called ${name} in your home folder. Choose another folder.`
        : "The folder could not be made. Choose a folder instead.",
    );
  }
  return folder;
}
