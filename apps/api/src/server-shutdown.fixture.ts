/**
 * The process server-shutdown.test.ts starts and stops: a small app run by
 * startApiServer. What happens to it is written to stdout synchronously, so
 * that no line is lost when the process exits.
 */
import { writeSync } from "node:fs";

import Fastify from "fastify";

import { startApiServer } from "../../../packages/api-core/src/server.ts";

const report = (line: string) => {
  writeSync(1, `${line}\n`);
};

const app = Fastify();

// Written the way the API's event streams are: hijacked and never ended.
app.get("/stream", (_request, reply) => {
  reply.hijack();
  reply.raw.writeHead(200, { "Content-Type": "text/event-stream" });
  reply.raw.write(": open\n\n");
});

app.get("/quick", async () => "answered");

app.get("/slow", async () => {
  report("slow-started");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return "answered";
});

// Longer than event streams are left open, shorter than a shutdown waits.
app.get("/very-slow", async () => {
  report("very-slow-started");
  await new Promise((resolve) => setTimeout(resolve, 6500));
  return "answered";
});

app.get("/never", async () => {
  report("never-started");
  await new Promise(() => {});
});

app.get("/throw", async () => {
  setImmediate(() => {
    throw new Error("thrown on purpose");
  });
  return "ok";
});

let connections = 0;
app.server.on("connection", () => report(`connection ${++connections}`));

app.addHook("onListen", async () => {
  const address = app.server.address();
  if (address && typeof address === "object") report(`port ${address.port}`);
});
// SAVE_MS: how long writing out buffered work takes.
app.addHook("onClose", async () => {
  const saveMs = Number(process.env.SAVE_MS ?? 0);
  if (saveMs) await new Promise((resolve) => setTimeout(resolve, saveMs));
  report("hook-ran");
});

// Added before startApiServer's own listener, so it is written first.
process.on("message", (message) => {
  if (message === "shutdown") report("stopping");
});

await startApiServer({
  app,
  database: { destroy: async () => report("database-closed") },
  host: "127.0.0.1",
  port: 0,
});
