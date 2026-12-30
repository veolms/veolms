import type { Plugin } from "vite";

const CONTRACT_FILE = /[\\/]packages[\\/]contracts[\\/]src[\\/].+\.ts$/u;

/**
 * Leaves out the shared contracts' schemas the web app never uses. Of some
 * 1,600 it uses about 80, but a schema written as a chain of calls
 * (`z.string().min(1)`) looks to the bundler like work that must be done, so
 * every page built nearly all of them as it started.
 *
 * Making a contract changes nothing outside itself (the package says so with
 * `"sideEffects": false`, which speaks for whole files only). Each one that
 * is made by a call is wrapped in a function call marked as pure, and the
 * bundler drops those whose result nobody reads.
 */
export function unusedContractsPlugin(): Plugin {
  return {
    name: "veo-unused-contracts",
    apply: "build",
    transform(code, id) {
      if (!CONTRACT_FILE.test(id.split("?")[0]!)) return null;
      const made: { start: number; end: number }[] = [];
      for (const statement of this.parse(code).body) {
        const declared =
          statement.type === "ExportNamedDeclaration"
            ? statement.declaration
            : statement;
        if (declared?.type !== "VariableDeclaration") continue;
        for (const { init } of declared.declarations) {
          if (init && isMadeByCall(init)) made.push(init);
        }
      }
      if (made.length === 0) return null;
      let next = code;
      for (const { start, end } of made.reverse()) {
        next = `${next.slice(0, start)}/* @__PURE__ */ (() => (${next.slice(start, end)}))()${next.slice(end)}`;
      }
      return { code: next, map: null };
    },
  };
}

/** A call that runs as the file loads, not one inside a function kept for later. */
function isMadeByCall(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(isMadeByCall);
  if (typeof node !== "object" || node === null) return false;
  const { type } = node as { type?: string };
  if (type === "ArrowFunctionExpression" || type === "FunctionExpression") {
    return false;
  }
  if (type === "CallExpression" || type === "NewExpression") return true;
  return Object.values(node).some(isMadeByCall);
}
