import * as monaco from "monaco-editor/editor/editor.api";

interface WorkerDescriptor {
  label?: string;
  moduleId?: string;
  createWorker?: () => Worker;
}

interface WebWorkerOptions extends WorkerDescriptor {
  createData: unknown;
  host?: Record<string, (...args: never[]) => unknown>;
  keepIdleModels?: boolean;
}

interface MonacoEnvironmentLike {
  getWorker?: (moduleId: string, label: string) => Worker;
  getWorkerUrl?: (moduleId: string, label: string) => string;
}

/**
 * monaco-editor's JSON language service imports `createWebWorker` from
 * `internal/common/workers.js`, and that module also imports every editor
 * feature for its worker bootstrap side effects. A settings editor needs a
 * handful of features (see SettingsJsonMonacoEditor), so the app aliases the
 * module to this file (vite.config.ts) and registers only those features
 * itself. The worker creation is the same as Monaco's own helper.
 */
export function createWebWorker<T extends object>(
  opts: WebWorkerOptions,
): monaco.editor.MonacoWebWorker<T> {
  const environment = (
    globalThis as unknown as { MonacoEnvironment?: MonacoEnvironmentLike }
  ).MonacoEnvironment;

  const worker = Promise.resolve()
    .then(() => {
      if (environment?.getWorker) {
        return environment.getWorker(
          opts.moduleId ?? "workerMain.js",
          opts.label ?? "monaco-editor-worker",
        );
      }
      if (environment?.getWorkerUrl) {
        return new Worker(
          environment.getWorkerUrl(
            opts.moduleId ?? "workerMain.js",
            opts.label ?? "monaco-editor-worker",
          ),
          {
            name: opts.label ?? "monaco-editor-worker",
            type: "module",
          },
        );
      }
      if (opts.createWorker) return opts.createWorker();
      throw new Error(
        "You must define a function MonacoEnvironment.getWorkerUrl or MonacoEnvironment.getWorker",
      );
    })
    .then((worker) => {
      worker.postMessage("ignore");
      worker.postMessage(opts.createData);
      return worker;
    });

  return monaco.editor.createWebWorker<T>({
    worker,
    host: opts.host,
    keepIdleModels: opts.keepIdleModels,
  });
}
