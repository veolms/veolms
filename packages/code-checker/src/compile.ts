/** Turns learner JSX, TypeScript and import/export into CommonJS. Shared by the website sandbox and the extension checker. */

export interface CodeProblem {
  message: string;
  file: string;
  line?: number;
  column?: number;
}

export class CodeTransformError extends Error {
  readonly problem: CodeProblem;
  constructor(problem: CodeProblem) {
    super(problem.message);
    this.problem = problem;
  }
}

const MODULE_SYNTAX = /^\s*(import\s|import\{|export\s|export\{)/m;
const JSX_OR_TS_FILE = /\.(jsx|tsx|ts)$/;

/** Whether a file must go through Sucrase before it can run. */
export function needsCompile(path: string, source: string) {
  return JSX_OR_TS_FILE.test(path) || MODULE_SYNTAX.test(source);
}

/** Parsers say where as "(3:5)" (Sucrase) or "[3:0-3:1]:" (meriyah). */
const POSITION_IN_MESSAGE =
  /^\[(\d+):(\d+)(?:-\d+:\d+)?\]:?\s*|\s*\((\d+):(\d+)\)\s*$/;

export function locationOf(error: unknown) {
  const value = error as {
    loc?: {
      line?: number;
      column?: number;
      start?: { line?: number; column?: number };
    };
    line?: number;
    column?: number;
  };
  const match = POSITION_IN_MESSAGE.exec(
    error instanceof Error ? error.message : String(error),
  );
  const line =
    value?.loc?.line ??
    value?.loc?.start?.line ??
    value?.line ??
    (match ? Number(match[1] ?? match[3]) : undefined);
  const column =
    value?.loc?.column ??
    value?.loc?.start?.column ??
    value?.column ??
    (match ? Number(match[2] ?? match[4]) : undefined);
  return {
    line: typeof line === "number" && line > 0 ? line : undefined,
    column: typeof column === "number" ? column + 1 : undefined,
  };
}

export function cleanMessage(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(POSITION_IN_MESSAGE, "")
    .replace(/'?end of source'?/, "the end of the code (is a } or ) missing?)");
}

/** JSX, TypeScript and import/export to CommonJS the sandbox can load. */
export const compileModule = async (path: string, source: string) =>
  (await loadCompiler())(path, source);

/** The same for code that cannot wait, once the compiler is here. */
export async function loadCompiler() {
  const { transform } = await import("sucrase");
  return (path: string, source: string) => compileWith(transform, path, source);
}

function compileWith(
  transform: typeof import("sucrase").transform,
  path: string,
  source: string,
) {
  const isTs = /\.tsx?$/.test(path);
  const hasJsx = /\.(jsx|tsx)$/.test(path) || /<[A-Za-z>]/.test(source);
  try {
    return transform(source, {
      transforms: [
        ...(hasJsx ? (["jsx"] as const) : []),
        ...(isTs ? (["typescript"] as const) : []),
        "imports",
      ],
      jsxRuntime: "automatic",
      production: true,
      filePath: path,
    }).code;
  } catch (error) {
    throw new CodeTransformError({
      message: `SyntaxError: ${cleanMessage(error)}`,
      file: path,
      ...locationOf(error),
    });
  }
}
