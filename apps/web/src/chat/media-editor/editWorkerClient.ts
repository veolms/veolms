/** The worker the editor draws in: started when needed, stopped when idle. */
import type { Size } from "@veolms/image-editor";

import type { WorkerAnswer, WorkerRequest } from "./editWorker";
import type { Rendered, RenderJob } from "./renderEdited";

/** With nothing to do for this long it is stopped, and its memory freed. */
const IDLE_MS = 15_000;

let worker: Worker | null = null;
let broken = false;
let lastId = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<
  number,
  { resolve: (answer: WorkerAnswer) => void; reject: (error: Error) => void }
>();

/** Whether this browser can draw off the page (Safari from 16.4). */
export function workerAvailable(): boolean {
  return (
    !broken &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    "convertToBlob" in OffscreenCanvas.prototype &&
    typeof createImageBitmap === "function"
  );
}

function stop() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}

function start(): Worker {
  if (worker) return worker;
  const started = new Worker(new URL("./editWorker.ts", import.meta.url), {
    type: "module",
  });
  started.onmessage = (event: MessageEvent<WorkerAnswer>) => {
    const answer = event.data;
    const asked = waiting.get(answer.id);
    waiting.delete(answer.id);
    if (waiting.size === 0) idle = setTimeout(stop, IDLE_MS);
    if (!asked) return;
    if ("error" in answer) asked.reject(new Error(answer.error));
    else asked.resolve(answer);
  };
  // It could not start (an old browser, a blocked script): the page draws.
  started.onerror = () => {
    broken = true;
    stop();
    for (const { reject } of waiting.values()) {
      reject(new Error("The worker stopped."));
    }
    waiting.clear();
  };
  worker = started;
  return started;
}

function ask(
  request: Omit<WorkerRequest, "id">,
  transfer: Transferable[] = [],
): Promise<WorkerAnswer> {
  clearTimeout(idle);
  const id = (lastId += 1);
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    try {
      start().postMessage({ ...request, id } as WorkerRequest, transfer);
    } catch (error) {
      waiting.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** The edited photo. Throws when the page has to draw it instead. */
export async function renderInWorker(
  job: RenderJob,
  canvases: Map<string, HTMLCanvasElement>,
): Promise<Rendered> {
  const bitmaps: [string, ImageBitmap][] = [];
  for (const [id, canvas] of canvases) {
    bitmaps.push([id, await createImageBitmap(canvas)]);
  }
  const request: Omit<Extract<WorkerRequest, { kind: "render" }>, "id"> = {
    kind: "render",
    job,
    bitmaps,
  };
  const answer = await ask(
    request,
    bitmaps.map(([, bitmap]) => bitmap),
  );
  if (!("blob" in answer)) throw new Error("Not a picture.");
  return answer;
}

/** A photo read upright at a size. Throws when the page has to read it. */
export async function readInWorker(
  file: Blob,
  source: Size,
  size: Size,
): Promise<ImageBitmap> {
  const request: Omit<Extract<WorkerRequest, { kind: "read" }>, "id"> = {
    kind: "read",
    file,
    source,
    ...size,
  };
  const answer = await ask(request);
  if (!("bitmap" in answer)) throw new Error("Not a picture.");
  return answer.bitmap;
}
