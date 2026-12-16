import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import type { FlowApp, FlowClient } from "./flow-app.ts";
import type { FlowCourse } from "./flow-courses.ts";

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** The website's "open in VS Code" step, then the editor's exchange. */
export async function editorTokenFor(flow: FlowApp, browser: FlowClient) {
  const handoff = await browser.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  assert.equal(handoff.status, 200, JSON.stringify(handoff.body));
  const editor = flow.visitor();
  const exchanged = await editor.post<{ token: string; tokenId: string }>(
    "/v1/auth/editor/exchange",
    { code: handoff.body.data!.code },
  );
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.body));
  return { editor, token: exchanged.body.data!.token };
}

/** The `sum` lab an author would write (as flow 11 writes it). */
const SUM_CONTENT = {
  statement: "Write `sum(a, b)` that returns the sum of `a` and `b`.",
  starterFiles: [{ path: "index.js", content: "function sum(a, b) {\n}\n" }],
  solutionFiles: [
    { path: "index.js", content: "function sum(a, b) {\n  return a + b;\n}\n" },
  ],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "t1",
        name: "Adds",
        args: [2, 3],
        expected: 5,
        compare: "deepEqual",
        hidden: false,
      },
      {
        id: "t2",
        name: "Negatives",
        args: [-4, 1],
        expected: -3,
        compare: "deepEqual",
        hidden: true,
      },
    ],
  },
};

/** A published `sum` lab on a lesson: create, write, publish. */
export async function createLab(
  _flow: FlowApp,
  admin: FlowClient,
  course: FlowCourse,
  lessonId: string,
  title = "Add two numbers",
  starterFiles: unknown[] = SUM_CONTENT.starterFiles,
) {
  const created = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/coding-exercises`,
    { lessonId, title, kind: "function" },
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const exerciseId = created.body.data!.id;
  const written = await admin.patch<{ editable: { suiteHash: string } }>(
    `/v1/coding-exercises/${exerciseId}`,
    { ...SUM_CONTENT, starterFiles },
  );
  assert.equal(written.status, 200, JSON.stringify(written.body));
  const published = await admin.post<{ assignments: { id: string }[] }>(
    `/v1/coding-exercises/${exerciseId}/publish`,
    {
      suiteHash: written.body.data!.editable.suiteHash,
      solutionPassed: true,
      starterFailed: true,
    },
  );
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return { exerciseId, assignmentId: published.body.data!.assignments[0]!.id };
}

/** Opens the notifications stream; everything it receives, as text. */
export async function openStream(
  flow: FlowApp,
  headers: Record<string, string>,
) {
  if (!flow.app.server.listening) {
    await flow.app.listen({ port: 0, host: "127.0.0.1" });
  }
  const { port } = flow.app.server.address() as AddressInfo;
  const received: string[] = [];
  const request = http.get({
    host: "127.0.0.1",
    port,
    path: "/v1/notifications/stream",
    headers,
  });
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      request.on("response", resolve);
      request.on("error", reject);
    },
  );
  assert.equal(response.statusCode, 200);
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => received.push(chunk));
  const text = () => received.join("");
  async function waitFor(needle: string, what: string) {
    for (let i = 0; i < 80 && !text().includes(needle); i += 1) {
      await sleep(100);
    }
    assert.ok(text().includes(needle), what);
  }
  await waitFor("event: ready", "the stream says ready");
  return { text, waitFor, close: () => request.destroy() };
}
