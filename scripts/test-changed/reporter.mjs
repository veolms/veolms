// Node test reporter: one JSON line per failed test, {name, file, line, column, message}.
import { fileURLToPath } from "node:url";

const toPath = (file) =>
  file?.startsWith("file:") ? fileURLToPath(file) : file;

// The assertion's own line, taken from the first stack frame inside the test file.
function assertionLine(stack, file) {
  if (!stack || !file) return null;
  const name = file.replaceAll("\\", "/").split("/").pop();
  for (const frame of String(stack).split("\n")) {
    const at = frame.replaceAll("\\", "/");
    const match = at.includes(name) && at.match(/:(\d+):(\d+)\)?\s*$/);
    if (match) return { line: Number(match[1]), column: Number(match[2]) };
  }
  return null;
}

export default async function* failuresAsJson(source) {
  for await (const event of source) {
    // "subtestsFailed" only sums up failures already listed one by one. A suite whose hook
    // threw has no such line of its own, so it stays.
    if (
      event.type !== "test:fail" ||
      event.data.details?.error?.failureType === "subtestsFailed"
    )
      continue;
    const { name, line, column, details } = event.data;
    const file = toPath(event.data.file);
    const error = details?.error?.cause ?? details?.error;
    const at = assertionLine(error?.stack, file) ?? { line, column };
    const message = String(error?.message ?? error ?? "failed")
      .split("\n")
      .slice(0, 8)
      .join("\n");
    yield `${JSON.stringify({ name, file, line: at.line, column: at.column, message })}\n`;
  }
}
