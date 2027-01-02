/**
 * Puts the lesson of generate.mjs into a locally running site, then runs the
 * gate against it:
 *
 *   node fixture/serve.mjs http://localhost:<web> http://localhost:<api> /learn/<course> [playwright arguments]
 *
 * The browser reaches the site through a small proxy, so the page and its
 * addresses stay unchanged. The proxy answers a lesson's start request with
 * a generated lesson, serves its files, and passes on everything else of
 * the site, as the learner of PLAYER_GATE_COOKIE. It reaches no other
 * address. Every lesson plays the green picture, but: lesson 3 plays the
 * blue one, lesson 5 plays as HLS, and lesson 7 is refused (403), as a
 * lesson is whose access was lost.
 *
 * For the reload cases the proxy damages video pieces when the test asks
 * it to (PLAYER_GATE_DAMAGE_URL): "?pieces=<n>&at=<seconds>" damages the
 * next n pieces of picture from that place of the lesson on, and
 * "?hold=1" keeps those pieces back until "?hold=0", so that the test can
 * move the playhead there before the first of them arrives. A damaged
 * piece keeps its boxes and has the contents of its media data
 * overwritten: the browser refuses it as it is added. It is marked
 * no-store, so the player's reload gets the good piece. "&then=hold" keeps
 * the further pieces of picture back once the damaged ones are out, until
 * "?hold=0": the reload the damage started then stays open, with no picture
 * of its own, for as long as the test needs. "?refuse=1" is a lost access:
 * from then on every lesson start, token renewal and lesson file is
 * answered 403, until "?refuse=0" ("?refuse=after": from the moment the last
 * damaged piece has gone out). These rules are in
 * support/lesson-proxy.ts.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import {
  ask,
  damagedSent,
  noDamage,
  pieceFate,
} from "../support/lesson-proxy.ts";

const [web, api, course, ...rest] = process.argv.slice(2);
if (!web || !api || !course) {
  console.error(
    "usage: node fixture/serve.mjs <web> <api> </learn/course> [...]",
  );
  process.exit(2);
}
// It passes a session on and plays as that learner: only on a site of this computer.
for (const address of [web, api]) {
  const { hostname } = new URL(address);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    console.error(`${hostname} is not this computer: refused`);
    process.exit(2);
  }
}
const suite = path.resolve(import.meta.dirname, "..");
const out = path.join(import.meta.dirname, "out");
const { seconds } = JSON.parse(
  fs.readFileSync(path.join(out, "lesson.json"), "utf8"),
);
const BLUE_LESSON = 3;
const HLS_LESSON = 5;
const REFUSED_LESSON = 7;
const TYPES = {
  ".mpd": "application/dash+xml",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".m4s": "video/iso.segment",
  ".m2t": "video/mp2t",
};

// Who the local site sees: a cookie of a learner signed in there, or a guest.
const cookie = process.env.PLAYER_GATE_COOKIE ?? "";

// Video pieces to damage or keep back, and the answers kept back.
const damage = noDamage();
const held = [];

/** The piece with the contents of its `mdat` box overwritten. */
function damaged(piece) {
  for (let at = 0; at + 8 <= piece.length;) {
    const size = piece.readUInt32BE(at);
    if (piece.toString("latin1", at + 4, at + 8) === "mdat") {
      piece.fill(0x5a, at + 8, size ? at + size : piece.length);
      return piece;
    }
    if (size < 8) break;
    at += size;
  }
  throw new Error("a video piece without media data: nothing to damage");
}

function lessonFile(request, response) {
  const { pathname } = new URL(request.url, web);
  if (!pathname.startsWith("/gate-lesson/")) return false;
  // /gate-lesson/<lesson number>/<dash or hls>/<file>. The HLS pieces are
  // .m2t on disk (see generate.mjs) and .ts to the player.
  const [, , lesson, ...rest] = pathname.split("/");
  const file = path
    .join(
      out,
      Number(lesson) === BLUE_LESSON ? "b" : "a",
      ...rest.map((part) => path.basename(part)),
    )
    .replace(/\.ts$/u, ".m2t");
  // Only a file of the lesson's own folder: ".." as a name leads out of it.
  const inside = file.startsWith(out + path.sep);
  if (!inside || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return true;
  }
  // seg-8 is the sound (see generate.mjs); init files stay whole.
  const number = Number(/seg-[0-7]-(\d+)\.m4s$/u.exec(file)?.[1]);
  const fate = pieceFate(damage, number);
  if (fate === "refuse") {
    response.writeHead(403, { "cache-control": "no-store" }).end();
    return true;
  }
  if (fate === "hold") {
    held.push(() => lessonFile(request, response));
    return true;
  }
  if (fate === "damage") {
    // The player gave this request up while it was kept back.
    if (response.destroyed || request.destroyed) return true;
    damagedSent(damage);
    // "as=page": what a network that answers every address with its own
    // page sends, with 200, in place of the piece.
    const body = damage.page
      ? Buffer.from(
          `<!DOCTYPE html><html><body>${"Sign in. ".repeat(200)}</body></html>`,
        )
      : damaged(fs.readFileSync(file));
    response
      .writeHead(200, {
        "content-type": TYPES[".m4s"],
        "content-length": body.length,
        "cache-control": "no-store",
      })
      .end(body);
    return true;
  }
  const body = file.endsWith(".m3u8")
    ? Buffer.from(fs.readFileSync(file, "utf8").replaceAll(".m2t", ".ts"))
    : fs.readFileSync(file);
  response
    .writeHead(200, {
      "content-type": TYPES[path.extname(file)],
      "content-length": body.length,
      // With "then=hold" the reload has to ask for its first piece again: out
      // of the browser's store it would come at once.
      "cache-control":
        damage.thenHold && number >= damage.from - 1
          ? "no-store"
          : "private, max-age=3600",
    })
    .end(body);
  return true;
}

function startAnswer(request, response) {
  const match =
    /\/courses\/([^/]+)\/lessons\/(\d+)\/playback-(bootstrap|token)/u.exec(
      request.url,
    );
  if (!match || request.method === "OPTIONS") return false;
  // A token renewal is the API's own business, until access is lost.
  if (match[3] === "token" && !damage.refuse) return false;
  if (match[3] === "bootstrap" && request.method !== "GET") return false;
  const number = Number(match[2]);
  const headers = {
    "content-type": "application/json",
    "cache-control": "no-store",
    "access-control-allow-origin": new URL(web).origin,
    "access-control-allow-credentials": "true",
  };
  if (number === REFUSED_LESSON || damage.refuse) {
    response.writeHead(403, headers).end(
      JSON.stringify({
        success: false,
        statusCode: 403,
        error: {
          code: "LESSON_ACCESS_DENIED",
          message: "You do not have access to this lesson.",
        },
      }),
    );
    return true;
  }
  const kind = number === HLS_LESSON ? "hls/master.m3u8" : "dash/manifest.mpd";
  response.writeHead(200, headers).end(
    JSON.stringify({
      success: true,
      data: {
        version: 1,
        courseSlug: match[1],
        lessonId: `gate-lesson-${number}`,
        mediaKey: `gate-lesson-${number}`,
        manifestUrl: `${new URL(web).origin}/gate-lesson/${number}/${kind}`,
        segmentToken: "gate",
        segmentTokenExpiresAt: 4_000_000_000,
        duration: seconds,
        title: `Lesson ${number}`,
        source: "paid-bootstrap-api",
      },
    }),
  );
  return true;
}

const site = new URL(web).host;
const server = new URL(api).host;
const proxy = http.createServer((request, response) => {
  // The test itself, not the browser: "/gate-damage[?pieces=&at=&hold=&then=&refuse=]".
  if (request.url.startsWith("/gate-damage")) {
    if (ask(damage, new URL(request.url, "http://x").searchParams)) {
      for (const answer of held.splice(0)) answer();
    }
    response
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ left: damage.left, served: damage.served }));
    return;
  }
  // A browser asks a proxy with the full address.
  const { host, hostname, port, pathname, search } = new URL(request.url);
  request.url = `${pathname}${search}`;
  if (host === site && lessonFile(request, response)) return;
  // The page reaches the API at its own address or through the site's /v1.
  const toApi = host === server || pathname.startsWith("/v1/");
  if (toApi && startAnswer(request, response)) return;
  if (host !== site && host !== server) {
    response.writeHead(502).end();
    return;
  }
  const upstream = http.request(
    {
      // "[::1]" is how an address writes it, not its name.
      hostname: hostname.replace(/^\[|\]$/gu, ""),
      port,
      path: request.url,
      method: request.method,
      headers: { ...request.headers, ...(toApi && cookie ? { cookie } : {}) },
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on("error", () => response.destroy());
  request.pipe(upstream);
});
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));

const gate = spawn(
  "pnpm",
  [
    "exec",
    "playwright",
    "test",
    "--config",
    "tests/player-gate/playwright.config.ts",
    ...rest,
  ],
  {
    cwd: path.resolve(suite, "../.."),
    stdio: "inherit",
    env: {
      ...process.env,
      PLAYER_GATE_URL: web,
      PLAYER_GATE_LESSONS: `${course}/lecture-1,${course}/lecture-3`,
      PLAYER_GATE_HLS_LESSON: `${course}/lecture-${HLS_LESSON}`,
      // The reload cases need the two pictures and the refused lesson.
      PLAYER_GATE_REFUSED_LESSON: `${course}/lecture-${REFUSED_LESSON}`,
      PLAYER_GATE_DAMAGE_URL: `http://127.0.0.1:${proxy.address().port}/gate-damage`,
      PLAYER_GATE_BROWSER_ARGS: [
        `--proxy-server=http://127.0.0.1:${proxy.address().port}`,
        "--proxy-bypass-list=<-loopback>",
        process.env.PLAYER_GATE_BROWSER_ARGS,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  },
);
gate.on("exit", (code) => process.exit(code ?? 1));
