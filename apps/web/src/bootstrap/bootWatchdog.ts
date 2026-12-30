/**
 * A page whose app never starts recovers by itself, and says why.
 *
 * Sometimes a normal Chrome tab on Android stayed on the built page for good:
 * the placeholders, the header's clock stopped at the second the page opened,
 * no error anywhere, while an incognito tab opened the same page at once.
 * One such tab was caught (Vivo X300 Ultra, 26 Nov 2026): the page and the
 * files it had timings for were all in within 0.5 s, but the module that
 * starts the app never ran, so one of its files was still on its way. A file
 * that never arrives has no timing, and nothing in the page has a time limit:
 * a start file read from the offline worker's storage, or asked for on a
 * connection that stopped answering, kept the app from starting forever.
 * Incognito has neither the worker nor the same connections.
 *
 * This runs first in the head, as plain old JavaScript like the outdated
 * browser check (it is source text for the same reason). When the app has
 * not started and nothing of the page has arrived for `limitMs` of the tab
 * being shown (longer on a slow line, or where the browser does not tell how
 * fast the line is), it:
 * 1. sends a report of what was still on its way (the start files with no
 *    timing or answered with an error, the slowest ones, the worker) to the API's
 *    `/diagnostics/boot-stalls`, logged there;
 * 2. the first time in the tab, removes the site's service worker (its
 *    stored files and stored pages are no longer used, nor its routes) and
 *    loads the page again. The app registers the worker again, and the chat
 *    notifications' subscription, on its next start;
 * 3. if it is stuck again within `retryWindowMs`, shows a short message with
 *    a Reload button instead of placeholders for good, and reports again.
 *
 * When a start file fails to load, the start script runs again in the same
 * page: at once, then once more after 1 s. The files that did arrive are kept
 * and run only once, so the app cannot start twice. Only recent browsers ask
 * for the failed file again (Chrome from 156, Firefox from 155; Safari
 * perhaps not when a file of a file failed): older ones keep the failure for
 * as long as the page lives, and the script fails again at once. So after the
 * last try the page recovers as above without waiting for `limitMs`, or, in a
 * tab in the background or offline, as soon as it is shown and online.
 *
 * A page that is only slow is left to start: each file that arrives begins
 * the wait again, and a processor busy with the start is not counted, as the
 * wait is added up from checks that such a page is late to run. The wait also
 * begins again in a tab in the background (Chrome may freeze it, and its page
 * is not being waited on) and offline, where a reload would only lose the
 * page. A page shown the "please update your browser" page
 * is left alone. The app marks that it started (`markAppStarted`, the first
 * thing entry.client does once its files are in).
 */
export const APP_STARTED_FLAG = "__veoAppStarted";
const RETRY_KEY = "veolms-boot-stall-retry";

const SCRIPT = `(function (c) {
  try {
    if (!("noModule" in document.createElement("script"))) return;
    if (/bot|crawl|spider|slurp/i.test(navigator.userAgent || "")) return;
    var w = window, d = document;
    var line = navigator.connection;
    var type = (line && line.effectiveType) || "";
    var limit = c.limitMs * (!line ? 2 : line.saveData || /2g$/.test(type) ? 3 : type === "3g" ? 2 : 1);
    var shown = 0, since = d.visibilityState === "visible" ? Date.now() : 0;
    d.addEventListener("visibilitychange", function () {
      if (d.visibilityState === "visible") { if (!since) since = Date.now(); }
      else if (since) { shown += Date.now() - since; since = 0; }
    });
    var waited = function () { return shown + (since ? Date.now() - since : 0); };
    var started = function () { return !!w[c.flag]; };
    // The browser keeps 250 timings unless told otherwise; the home page alone starts with more files.
    if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(2000);

    var report = function (retry) {
      try {
        var timed = {}, slow = [], entries = performance.getEntriesByType("resource");
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          // Chrome also times files that were answered with an error.
          if (!(e.responseStatus >= 400)) timed[e.name] = 1;
          if (/\\/assets\\//.test(e.name)) slow.push(e);
        }
        slow.sort(function (a, b) { return b.responseEnd - a.responseEnd; });
        var wanted = {}, links = d.querySelectorAll('link[rel="modulepreload"]');
        for (var j = 0; j < links.length; j++) wanted[links[j].href] = links[j].getAttribute("media") || "";
        var scripts = d.querySelectorAll('script[type="module"]');
        for (var k = 0; k < scripts.length; k++) {
          var text = scripts[k].textContent || "", m, found = /["'](\\/assets\\/[^"']+\\.js)["']/g;
          while ((m = found.exec(text))) wanted[new URL(m[1], location.href).href] = wanted[new URL(m[1], location.href).href] || "";
        }
        var missing = [];
        for (var url in wanted) if (!timed[url]) missing.push(url.replace(location.origin, "") + (wanted[url] ? " (" + wanted[url] + ")" : ""));
        var short = function (x) { return x.name.replace(location.origin, "") + " " + Math.round(x.startTime) + "/" + Math.round(x.workerStart) + "/" + Math.round(x.requestStart) + "/" + Math.round(x.responseStart) + "/" + Math.round(x.responseEnd); };
        var nav = performance.getEntriesByType("navigation")[0];
        var workers = navigator.serviceWorker;
        var body = {
          path: location.pathname,
          waitedMs: Math.round(waited()),
          sinceOpenMs: Math.round(performance.now()),
          retry: retry,
          readyState: d.readyState,
          routerManifest: !!w.__reactRouterManifest,
          routeModules: !!w.__reactRouterRouteModules,
          worker: workers && workers.controller ? workers.controller.state : "none",
          page: nav ? Math.round(nav.workerStart) + "/" + Math.round(nav.responseStart) + "/" + Math.round(nav.responseEnd) + "/" + Math.round(nav.domContentLoadedEventStart) : "",
          files: entries.length,
          missing: missing.slice(0, 30),
          slowest: slow.slice(0, 8).map(short),
          connection: type + (line && line.saveData ? " save-data" : ""),
          ua: (navigator.userAgent || "").slice(0, 200)
        };
        var data = JSON.stringify(body);
        if (navigator.sendBeacon) navigator.sendBeacon(c.reportUrl, data);
        else fetch(c.reportUrl, { method: "POST", body: data, keepalive: true, credentials: "include" });
      } catch (error) {}
    };

    var notice = function () {
      if (d.getElementById("veo-boot-stall")) return;
      var box = d.createElement("div");
      box.id = "veo-boot-stall";
      box.setAttribute("role", "alert");
      box.style.cssText = "position:fixed;left:16px;right:16px;bottom:24px;z-index:2147483647;margin:0 auto;max-width:420px;padding:14px 16px;border-radius:14px;background:#1c2333;color:#eef2fa;font:15px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center";
      var words = d.createElement("span");
      words.style.flex = "1";
      words.appendChild(d.createTextNode("This page is taking longer than usual."));
      var button = d.createElement("button");
      button.type = "button";
      button.style.cssText = "flex:none;border:0;border-radius:10px;padding:9px 14px;background:#7193ff;color:#07102a;font:inherit;font-weight:600;cursor:pointer";
      button.appendChild(d.createTextNode("Reload"));
      button.onclick = function () { location.reload(); };
      box.appendChild(words);
      box.appendChild(button);
      (d.body || d.documentElement).appendChild(box);
    };

    var recovering = false;
    var over = function () { return recovering || started() || d.querySelector("main.ob"); };
    var recover = function () {
      recovering = true;
      var retry = false;
      try {
        var at = Number(w.sessionStorage.getItem(c.retryKey)) || 0;
        // From when this page opened: one that trickled in for longer than the window must not reload again.
        retry = at > 0 && Date.now() - performance.now() - at < c.retryWindowMs;
        if (!retry) w.sessionStorage.setItem(c.retryKey, String(Date.now()));
      } catch (error) {
        // Without the tab's storage a reload could loop: only the message.
        retry = true;
      }
      report(retry);
      if (retry) { notice(); return; }
      var gone = false;
      var reload = function () { if (!gone && !started()) { gone = true; location.reload(); } };
      var workers = navigator.serviceWorker;
      if (workers && workers.getRegistrations) {
        workers.getRegistrations().then(function (all) {
          return Promise.all(all.map(function (r) { return r.unregister(); }));
        }).then(reload, reload);
        setTimeout(reload, 1500);
      } else reload();
    };

    var fails = 0;
    var startFailed = function (script) {
      if (over()) return;
      fails++;
      if (fails > 2) { if (d.visibilityState === "visible" && navigator.onLine !== false) recover(); return; }
      setTimeout(function () {
        if (over() || !script.parentNode) return;
        var again = d.createElement("script");
        again.type = "module";
        again.async = true;
        again.textContent = script.textContent;
        script.parentNode.replaceChild(again, script);
      }, fails === 1 ? 0 : 1000);
    };
    // A file the start script names in an import statement: the script element fails.
    w.addEventListener("error", function (e) {
      var script = e.target;
      if (script && script.tagName === "SCRIPT" && script.type === "module" && /\\/assets\\//.test(script.textContent)) startFailed(script);
    }, true);
    // A file its import() needs: the promise is refused, naming the file asked for (Safari names none).
    w.addEventListener("unhandledrejection", function (e) {
      var words = String((e.reason && e.reason.message) || "");
      if (over() || !/dynamically imported module|Importing a module script failed/i.test(words)) return;
      var file = /\\/assets\\/[^\\s"']+\\.js/.exec(words), scripts = d.querySelectorAll('script[type="module"]');
      for (var i = 0; i < scripts.length; i++) {
        if (scripts[i].textContent.indexOf(file ? file[0] : 'import("/assets/') < 0) continue;
        e.preventDefault();
        startFailed(scripts[i]);
        return;
      }
    });

    var arrived = 0, quiet = 0;
    var check = function () {
      if (over()) return;
      // The files that are in, and how much of the document is.
      var now = performance.getEntriesByType("resource").filter(function (e) { return /\\/assets\\//.test(e.name); }).length + d.getElementsByTagName("*").length;
      if (now !== arrived || d.visibilityState !== "visible" || navigator.onLine === false) { arrived = now; quiet = 0; }
      else quiet += fails > 2 ? limit : 500;
      if (quiet < limit) { setTimeout(check, 500); return; }
      recover();
    };
    setTimeout(check, 500);
  } catch (error) {}
})(__CONFIG__);`;

/** For the first scripts in the document head (see root.tsx). */
export function getBootWatchdogScript(apiBaseUrl: string): string {
  return SCRIPT.replace(
    "__CONFIG__",
    JSON.stringify({
      flag: APP_STARTED_FLAG,
      retryKey: RETRY_KEY,
      limitMs: 6000,
      retryWindowMs: 2 * 60 * 1000,
      reportUrl: `${apiBaseUrl.replace(/\/+$/, "")}/diagnostics/boot-stalls`,
    }),
  );
}

/** The app's files are in and it is starting: the watchdog stands down. */
export function markAppStarted(): void {
  (window as unknown as Record<string, unknown>)[APP_STARTED_FLAG] = true;
  document.getElementById("veo-boot-stall")?.remove();
}
