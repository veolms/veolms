// One API process (its own background jobs included) with people signing up and paying.
import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";

const root = process.env.ROOT;
const pg = createRequire(`${root}/packages/database/package.json`)("pg");
const person = new AsyncLocalStorage();

// How long each request waits for a database connection.
const connect = pg.Pool.prototype.connect;
pg.Pool.prototype.connect = function (callback) {
  const now = person.getStore();
  if (callback || !now) return connect.call(this, callback);
  const from = performance.now();
  return connect.call(this).finally(() => (now.wait += performance.now() - from));
};

// Recording = from its savepoint to the savepoint's release. The rest of the
// webhook queries are the worker's: how many run at once is its connections.
let workerNow = 0;
let workerMax = 0;
const query = pg.Client.prototype.query;
pg.Client.prototype.query = function (...args) {
  const text = typeof args[0] === "string" ? args[0] : args[0]?.text;
  if (!text || typeof args.at(-1) === "function") return query.apply(this, args);
  const now = person.getStore();
  if (now && /^savepoint \S*webhook_event/u.test(text.trim())) this.recordingFrom = performance.now();
  const result = query.apply(this, args);
  if (now && /^release savepoint \S*webhook_event/u.test(text.trim())) {
    const from = this.recordingFrom;
    result.then(() => { now.recording += performance.now() - from; now.recorded += 1; }, () => {});
  }
  if (!now && /outgoing_webhook/u.test(text)) {
    workerMax = Math.max(workerMax, ++workerNow);
    const end = () => { workerNow -= 1; };
    result.then(end, end);
  }
  return result;
};

const { startFlowApp, signedInAdmin } = await import(`${root}/apps/api/test/flows/setup/flow-app.ts`);
const { createCourse } = await import(`${root}/apps/api/test/flows/setup/flow-courses.ts`);
const { getDatabasePoolMetrics } = await import(`${root}/packages/database/src/index.ts`);
const flow = await startFlowApp();
const next = (type) => new Promise((resolve) => process.on("message", function on(m) {
  if (m.type === type) { process.off("message", on); resolve(m); }
}));
if (process.env.FIRST) {
  await signedInAdmin(flow);
  const course = await createCourse(flow, { price: 1000 });
  process.send({ type: "course", id: course.id });
}
process.send({ type: "ready" });
const { courseId, perSecond } = await next("go");

let counting = false;
let going = true;
process.on("message", (m) => {
  if (m.type === "count") { counting = true; workerMax = workerNow; }
  if (m.type === "stop") { counting = false; going = false; }
});
let samples = 0, waits = 0;
setInterval(() => {
  if (!counting) return;
  for (const m of getDatabasePoolMetrics()) {
    if (m.name.endsWith("-read")) continue;
    samples += 1;
    if (m.waiting > 0) waits += 1;
  }
}, 2);

const signUp = [], pay = [], failures = [];
const timed = async (list, count, work) => {
  const now = { wait: 0, recording: 0, recorded: 0 };
  const from = performance.now();
  const answer = await person.run(now, work);
  if (count) list.push({ ms: performance.now() - from, ...now });
  return answer;
};
const ok = (name, answer) => {
  if (answer.status >= 300) throw new Error(`${name} ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
  return answer.body.data;
};
const someone = async (n) => {
  const count = counting, visitor = flow.visitor(), who = `load${process.pid}x${n}`;
  const code = await visitor.requestCode(`${who}@flow.test`);
  ok("register", await timed(signUp, count, () => visitor.post("/v1/auth/register", {
    email: `${who}@flow.test`, code, username: who.slice(0, 20), displayName: "Load Person",
  })));
  const order = ok("order", await visitor.post("/v1/checkout/orders", { items: [{ itemType: "course", courseId }] }));
  const paid = flow.gateway.pay(order.gateway.gatewayOrderId);
  ok("pay", await timed(pay, count, () => visitor.post("/v1/payments/verify", {
    orderId: order.order.id, gatewayOrderId: order.gateway.gatewayOrderId, ...paid,
  })));
};
const all = [];
for (let n = 0; going; n += 1) {
  all.push(someone(n).catch((error) => failures.push(error.message)));
  await new Promise((resolve) => setTimeout(resolve, 1000 / perSecond));
}
await Promise.all(all);
process.send({ type: "done", signUp, pay, failures, samples, waits, workerMax }, () => process.exit(0));
