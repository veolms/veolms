// node run.mjs before|after <checkout> <database url> <warm-up s> <measured s> <people per second and process>
import { fork } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { loadavg } from "node:os";
import { fileURLToPath } from "node:url";

const [kind, root, url, warm, seconds, perSecond] = process.argv.slice(2);
const pg = createRequire(`${root}/packages/database/package.json`)("pg");
const db = new pg.Client(url);
await db.connect();
const sleep = (s) => new Promise((resolve) => setTimeout(resolve, s * 1000));
const env = {
  ...process.env, ROOT: root, FLOW_TEST_DATABASE_URL: url, DATABASE_READ_URL: url, DATABASE_WRITE_POOL_MAX: "4",
  OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK: "true", OUTGOING_WEBHOOKS_INTERVAL_SECONDS: "1",
};
const file = fileURLToPath(new URL("./process.mjs", import.meta.url));
const processes = [];
let courseId;
for (const FIRST of ["1", ""]) {
  const p = fork(file, { env: { ...env, FIRST }, cwd: `${root}/apps/api` });
  p.on("message", (m) => { if (m.type === "course") courseId = m.id; });
  p.wait = (type) => new Promise((resolve, reject) => {
    p.on("message", (m) => m.type === type && resolve(m));
    p.on("exit", (code) => code && reject(new Error(`process ended ${code}`)));
  });
  processes.push(p);
  await p.wait("ready");
  console.log(`${kind}: process ready after ${process.uptime().toFixed(0)} s`);
}
const say = (m) => processes.forEach((p) => p.send(m));

const hits = [0, 0, 0, 0, 0];
if (kind === "after") {
  process.env.FLOW_TEST_DATABASE_URL = url;
  const api = `${root}/apps/api`;
  await import(`${api}/test/flows/setup/flow-env.ts`);
  const { encryptSecret } = await import(`${api}/src/lib/secret-crypto.ts`);
  const { createWebhookSecret } = await import(`${api}/src/modules/outgoing-webhooks/webhook-signature.ts`);
  const ids = [];
  for (const n of hits.keys()) {
    // The last one takes the message and never answers.
    const server = createServer((q, r) => { q.resume(); hits[n] += 1; if (n < 4) r.end("ok"); });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { rows } = await db.query(
      `insert into outgoing_webhook_endpoints (id,name,address_encrypted,host,event_types,state,send_contact_details,secret_encrypted)
       values (gen_random_uuid(),$1,$2,'127.0.0.1',$3,'on',true,$4) returning id`,
      [`Load ${n}`, encryptSecret(`http://127.0.0.1:${server.address().port}/hook`),
        ["user.registered", "enrollment.created", "payment.completed", "course.completed", "certificate.issued"],
        encryptSecret(createWebhookSecret())]);
    ids.push(rows[0].id);
  }
  globalThis.backlog = () => db.query(
    `insert into outgoing_webhook_events (event_type,dedupe_key,endpoint_ids,user_id,facts)
     select 'user.registered', gen_random_uuid()::text, $1::uuid[], (select id from users limit 1), '{"source":"self_signup"}'
     from generate_series(1,10000)`, [ids]);
}

const cpu = () => readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/u).slice(1, 9).map(Number);
const done = Promise.all(processes.map((p) => p.wait("done")));
const loadBefore = loadavg()[0];
say({ type: "go", courseId, perSecond: +perSecond });
await sleep(+warm);
await globalThis.backlog?.();
await sleep(1);
const from = cpu();
say({ type: "count" });
const probe = [];
for (const until = Date.now() + seconds * 1000; Date.now() < until; await sleep(0.05)) {
  const at = performance.now();
  await db.query("select 1");
  probe.push(performance.now() - at);
}
say({ type: "stop" });
const to = cpu();
console.log("measured; waiting for the last people");
const r = await done;

const pct = (list, p) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? +s[Math.max(0, Math.ceil(p * s.length) - 1)].toFixed(2) : null;
};
const both = (key) => r.flatMap((x) => x[key]);
const half = (list) => ({ n: list.length, p50: pct(list, 0.5), p95: pct(list, 0.95) });
const spent = to.map((v, i) => v - from[i]);
const total = spent.reduce((a, b) => a + b, 0);
const one = (key) => ({
  time: half(both(key).map((x) => x.ms)),
  waitForConnection: half(both(key).map((x) => x.wait)),
  recording: half(both(key).filter((x) => x.recorded).map((x) => x.recording)),
});
const out = {
  kind, commit: process.env.COMMIT, signUp: one("signUp"), payment: one("pay"),
  someoneWaitsPercent: +((100 * both("waits").reduce((a, b) => a + b)) / both("samples").reduce((a, b) => a + b)).toFixed(1),
  workerConnections: both("workerMax"), emptyQuestion: half(probe),
  failures: both("failures").length, firstFailure: both("failures")[0],
  machine: { loadBefore: +loadBefore.toFixed(2), loadAfter: +loadavg()[0].toFixed(2), busyPercent: +((100 * (total - spent[3] - spent[4])) / total).toFixed(0), stolenPercent: +((100 * spent[7]) / total).toFixed(1) },
};
if (kind === "after") {
  out.hits = hits;
  out.messages = (await db.query("select status, count(*)::int n from outgoing_webhook_deliveries group by 1 order by 1")).rows;
  out.notPrepared = (await db.query("select count(*)::int n from outgoing_webhook_events where prepared_at is null")).rows[0].n;
}
console.log(JSON.stringify(out, null, 1));
appendFileSync(process.env.RESULTS, `${JSON.stringify(out)}\n`);
process.exit(0);
