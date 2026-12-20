import type { CheckResult } from "@veolms/code-checker";

/** 1-based line of the first place `name` is defined as a function or exported value. */
export function functionLine(source: string, name: string): number | undefined {
  const n = name.replace(/[$]/g, "\\$&");
  const re = new RegExp(
    `^\\s*(?:export\\s+)?(?:(?:async\\s+)?function\\s*\\*?\\s*${n}\\b|(?:const|let|var)\\s+${n}\\s*=|(?:module\\.)?exports\\.${n}\\s*=)`,
  );
  const i = source.split(/\r?\n/).findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

/** Where a failing check points: its own file:line, else the entry (function labs: the function). */
export function jumpTarget(
  r: Pick<CheckResult, "file" | "line">,
  lab: { files: string[]; entry: string; entryLine?: number },
): { file: string; line: number } | undefined {
  if (r.file === undefined)
    return lab.entryLine === undefined
      ? undefined
      : { file: lab.entry, line: lab.entryLine };
  if (r.line !== undefined && lab.files.includes(r.file))
    return { file: r.file, line: r.line };
  return { file: lab.entry, line: lab.entryLine ?? 1 };
}
