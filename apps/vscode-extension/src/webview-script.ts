/**
 * The script that runs inside the panel's webview. It is plain JavaScript in
 * a string (not a function turned into text) so what runs is exactly what the
 * test runs. The page in the frame is the site, and everything from it is
 * untrusted: this script only passes on messages of channel `veolms-editor`
 * that come from the frame's own window with the site's origin, and it posts
 * into the frame with the site's origin as target, never "*".
 *
 * Messages in the shape `{ channel, type, data? }`:
 *  - to the page: `hello` (repeated until it answers `ready`), `message`;
 *  - from the page: `ready`, `message` (one bridge protocol message, as text).
 * Between this script and the extension: `{ kind: "page" | "toPage", data }`.
 */
export function relayScript(siteOrigin: string): string {
  // JSON for a script: "<" is escaped so the text can never close the tag.
  const site = JSON.stringify(siteOrigin).replace(/</g, "\\u003c");
  return `(function () {
  var SITE = ${site};
  var CHANNEL = "veolms-editor";
  var HELLO_EVERY_MS = 400;
  var HELLO_FAST_FOR_MS = 10000;
  var HELLO_SLOW_EVERY_MS = 2000;
  var vscode = acquireVsCodeApi();
  var frame = document.getElementById("page");
  var timer = null;
  var ready = false;

  function toPage(message) {
    var target = frame.contentWindow;
    if (target) target.postMessage(message, SITE);
  }
  function stopHello() {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
  }
  // The page may start long after the frame loads (a dev server compiles on
  // demand), so hello is repeated until it answers: every 400 ms for the first
  // 10 s, then every 2 s with no end.
  function startHello() {
    stopHello();
    ready = false;
    var started = Date.now();
    var last = started;
    function hello() {
      if (ready) return stopHello();
      var now = Date.now();
      if (now - started > HELLO_FAST_FOR_MS && now - last < HELLO_SLOW_EVERY_MS) return;
      last = now;
      toPage({ channel: CHANNEL, type: "hello" });
    }
    timer = window.setInterval(hello, HELLO_EVERY_MS);
    hello();
  }

  frame.addEventListener("load", startHello);
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (frame.contentWindow && event.source === frame.contentWindow) {
      if (event.origin !== SITE || data.channel !== CHANNEL) return;
      if (data.type === "ready") {
        ready = true;
        stopHello();
      } else if (data.type === "message" && typeof data.data === "string") {
        vscode.postMessage({ kind: "page", data: data.data });
      }
      return;
    }
    // VS Code hands the extension's messages over with the webview's own
    // origin, and not always from window.parent; no page can take that origin.
    if (event.origin === window.location.origin && data.kind === "toPage" && typeof data.data === "string") {
      toPage({ channel: CHANNEL, type: "message", data: data.data });
    }
  });
  startHello();
})();`;
}
