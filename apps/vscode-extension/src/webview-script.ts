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
 *  - to the page: also `theme` (the editor's colours, after `ready` and on every change);
 * Between this script and the extension: `{ kind: "page" | "toPage", data }`,
 * from the panel's own frame `{ kind: "openPart", index }` and `{ kind: "openSite" }`,
 * and to it `{ kind: "chrome", html }` (the frame drawn again).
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
  var LOADING_MAX_MS = 20000;
  var THEME_VARS = [
    "--vscode-font-family", "--vscode-font-size", "--vscode-editor-font-family",
    "--vscode-foreground", "--vscode-descriptionForeground", "--vscode-editor-background",
    "--vscode-sideBar-background", "--vscode-panel-border", "--vscode-widget-border",
    "--vscode-focusBorder", "--vscode-textLink-foreground", "--vscode-textCodeBlock-background",
    "--vscode-button-background", "--vscode-button-foreground", "--vscode-button-hoverBackground",
    "--vscode-button-secondaryBackground", "--vscode-button-secondaryForeground",
    "--vscode-list-hoverBackground", "--vscode-list-activeSelectionBackground",
    "--vscode-testing-iconPassed", "--vscode-testing-iconFailed",
    "--vscode-diffEditor-insertedTextBackground", "--vscode-diffEditor-removedTextBackground",
    "--vscode-contrastBorder"
  ];
  var vscode = acquireVsCodeApi();
  var frame = document.getElementById("page");
  var stage = document.getElementById("stage");
  var chrome = document.getElementById("chrome");
  var timer = null;
  var ready = false;

  // A placeholder covers the page until it answers (or 20 s pass: it may show its own error).
  function setLoading(on) {
    stage.className = on ? "loading" : "";
    stage.setAttribute("aria-busy", on ? "true" : "false");
  }
  function themeKind() {
    var cls = document.body.className || "";
    if (cls.indexOf("vscode-high-contrast-light") >= 0) return "hc-light";
    if (cls.indexOf("vscode-high-contrast") >= 0) return "hc";
    return cls.indexOf("vscode-light") >= 0 ? "light" : "dark";
  }
  // The page takes the learner's colours; it uses only the names listed here.
  function postTheme() {
    if (!ready) return;
    var style = window.getComputedStyle(document.documentElement);
    var vars = {};
    for (var i = 0; i < THEME_VARS.length; i++) {
      var value = String(style.getPropertyValue(THEME_VARS[i])).trim();
      if (value) vars[THEME_VARS[i]] = value;
    }
    toPage({ channel: CHANNEL, type: "theme", data: { kind: themeKind(), vars: vars } });
  }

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
    setLoading(true);
    var started = Date.now();
    var last = started;
    function hello() {
      if (ready) return stopHello();
      var now = Date.now();
      if (now - started > LOADING_MAX_MS) setLoading(false);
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
        setLoading(false);
        postTheme();
      } else if (data.type === "message" && typeof data.data === "string") {
        vscode.postMessage({ kind: "page", data: data.data });
      }
      return;
    }
    // VS Code hands the extension's messages over with the webview's own
    // origin, and not always from window.parent; no page can take that origin.
    if (event.origin !== window.location.origin) return;
    if (data.kind === "toPage" && typeof data.data === "string") {
      toPage({ channel: CHANNEL, type: "message", data: data.data });
    } else if (data.kind === "chrome" && typeof data.html === "string") {
      chrome.innerHTML = data.html;
    }
  });
  // The panel's own frame: part tabs and the footer link. Nothing else is clickable here.
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var part = target.closest("[data-part]");
    if (part) {
      // The tab already shown stays as it is: reopening it would drop a check's results.
      if (part.getAttribute("aria-current") === "true") return;
      var index = Number(part.getAttribute("data-part"));
      if (index >= 0 && Math.floor(index) === index && part.getAttribute("data-part") !== "") {
        vscode.postMessage({ kind: "openPart", index: index });
      }
    } else if (target.closest("[data-site]")) {
      event.preventDefault();
      vscode.postMessage({ kind: "openSite" });
    }
  });
  if (window.MutationObserver) {
    var observer = new window.MutationObserver(postTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }
  startHello();
})();`;
}
