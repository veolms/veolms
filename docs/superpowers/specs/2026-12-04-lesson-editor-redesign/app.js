/* Small vanilla behaviour for the mock-ups: rail, panels, lists, menus, tabs, switches. */
(function () {
  var uid = 0;
  // Narrow windows start with the rail on icons, so the work area keeps its room.
  if (window.innerWidth < 1200)
    document.querySelectorAll(".editor[data-auto-rail]").forEach(function (e) {
      e.classList.add("no-anim");
      e.classList.add("rail-closed");
      if (e.hasAttribute("data-auto-panel")) e.classList.add("panel-closed");
      void e.offsetWidth;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          e.classList.remove("no-anim");
        });
      });
    });
  // The app's sidebar toggle (shell/SidebarToggleIcon.tsx): a tile with the sidebar cut out.
  document.querySelectorAll(".side-toggle").forEach(function (btn) {
    var id = "cut" + uid++;
    btn.insertAdjacentHTML(
      "afterbegin",
      '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><mask id="' +
        id +
        '" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="white"/>' +
        '<rect class="cut" x="9" y="9" width="26" height="46" rx="8" fill="black"/></mask>' +
        '<rect x="2" y="2" width="60" height="60" rx="13" fill="var(--toggle-surface)" mask="url(#' +
        id +
        ')"/></svg>',
    );
  });

  function setCut(btn, open) {
    var cut = btn.querySelector(".cut");
    if (cut) cut.style.width = open ? "26px" : "17px";
  }

  // Left rail: 232px <-> 64px.
  document.querySelectorAll("[data-toggle-rail]").forEach(function (btn) {
    var ed = document.querySelector(btn.getAttribute("data-toggle-rail"));
    function sync() {
      var open = !ed.classList.contains("rail-closed");
      btn.setAttribute("aria-expanded", String(open));
      btn.setAttribute(
        "aria-label",
        open ? "Shrink lesson parts to icons" : "Show lesson part names",
      );
      btn.title = btn.getAttribute("aria-label");
      setCut(btn, open);
      ed.querySelectorAll(".rail-item").forEach(function (it) {
        if (!open) it.title = it.querySelector(".name").textContent;
        else it.removeAttribute("title");
      });
    }
    btn.addEventListener("click", function () {
      ed.classList.toggle("rail-closed");
      sync();
    });
    sync();
  });

  // Right panel: open <-> 0px. Every [data-toggle-panel] button controls the same panel.
  var panelButtons = document.querySelectorAll("[data-toggle-panel]");
  function syncPanel(ed) {
    var open = !ed.classList.contains("panel-closed");
    document
      .querySelectorAll('[data-toggle-panel="#' + ed.id + '"]')
      .forEach(function (b) {
        if (b.hasAttribute("data-keep-label")) return;
        b.setAttribute("aria-expanded", String(open));
      });
    var pill = ed.querySelector(".closed-pill");
    if (pill) pill.classList.toggle("show", !open);
  }
  panelButtons.forEach(function (btn) {
    var ed = document.querySelector(btn.getAttribute("data-toggle-panel"));
    btn.addEventListener("click", function () {
      var want = btn.getAttribute("data-panel-action");
      if (want === "close") ed.classList.add("panel-closed");
      else if (want === "open") ed.classList.remove("panel-closed");
      else ed.classList.toggle("panel-closed");
      syncPanel(ed);
    });
    syncPanel(ed);
  });

  // Inner lists (quizzes, labs): open -> strip -> closed, set by explicit buttons.
  document.querySelectorAll("[data-list]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var host = document.querySelector(btn.getAttribute("data-list-host"));
      var state = btn.getAttribute("data-list");
      if (state === "toggle-strip")
        state =
          host.getAttribute("data-list-state") === "strip" ? "open" : "strip";
      if (state === "toggle-closed")
        state =
          host.getAttribute("data-list-state") === "closed" ? "open" : "closed";
      host.setAttribute("data-list-state", state);
      document
        .querySelectorAll(
          '[data-list-host="' + btn.getAttribute("data-list-host") + '"]',
        )
        .forEach(function (b) {
          var s = host.getAttribute("data-list-state");
          if (b.hasAttribute("data-show-when"))
            b.hidden =
              b.getAttribute("data-show-when").split(" ").indexOf(s) < 0;
          if (b.getAttribute("data-list") === "toggle-strip") {
            b.setAttribute(
              "aria-label",
              s === "strip" ? "Show the list" : "Shrink the list",
            );
            b.title = b.getAttribute("aria-label");
            setCut(b, s !== "strip");
          }
        });
    });
  });
  document.querySelectorAll('[data-list="toggle-strip"]').forEach(function (b) {
    b.setAttribute("aria-label", "Shrink the list");
    b.title = "Shrink the list";
  });
  document.querySelectorAll("[data-show-when]").forEach(function (b) {
    var host = document.querySelector(b.getAttribute("data-list-host"));
    b.hidden =
      b
        .getAttribute("data-show-when")
        .split(" ")
        .indexOf(host.getAttribute("data-list-state")) < 0;
  });

  // Menus.
  document.querySelectorAll("[data-menu]").forEach(function (btn) {
    var menu = document.getElementById(btn.getAttribute("data-menu"));
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = !menu.classList.contains("open");
      closeMenus();
      menu.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", String(open));
    });
  });
  function closeMenus() {
    document.querySelectorAll(".menu.open").forEach(function (m) {
      m.classList.remove("open");
    });
    document.querySelectorAll("[data-menu]").forEach(function (b) {
      b.setAttribute("aria-expanded", "false");
    });
  }
  document.addEventListener("click", closeMenus);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeMenus();
  });

  // Tabs (role=tablist): buttons with aria-controls.
  document.querySelectorAll('[role="tablist"]').forEach(function (list) {
    var tabs = list.querySelectorAll('[role="tab"]');
    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        tabs.forEach(function (t) {
          var on = t === tab;
          t.setAttribute("aria-selected", String(on));
          t.tabIndex = on ? 0 : -1;
          var p = document.getElementById(t.getAttribute("aria-controls"));
          if (p) p.hidden = !on;
        });
      });
    });
  });

  // Switches and pressed-groups.
  document.querySelectorAll(".switch").forEach(function (s) {
    s.setAttribute("role", "switch");
    s.addEventListener("click", function () {
      s.setAttribute(
        "aria-checked",
        String(s.getAttribute("aria-checked") !== "true"),
      );
    });
  });
  document.querySelectorAll("[data-single]").forEach(function (g) {
    g.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        g.querySelectorAll("button").forEach(function (o) {
          o.setAttribute("aria-pressed", String(o === b));
        });
      });
    });
  });

  // Expandable rows.
  document.querySelectorAll("[data-expand]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var row = btn.closest("[data-row]");
      var open = row.getAttribute("data-open") !== "true";
      row.setAttribute("data-open", String(open));
      row.querySelectorAll("[data-expand]").forEach(function (b) {
        b.setAttribute("aria-expanded", String(open));
      });
    });
  });

  // Selectable lists (quizzes, labs, rail parts inside a page).
  document.querySelectorAll("[data-select-group]").forEach(function (group) {
    var items = group.querySelectorAll("[data-select]");
    items.forEach(function (it) {
      it.addEventListener("click", function () {
        items.forEach(function (o) {
          o.setAttribute("aria-current", o === it ? "true" : "false");
        });
        var target = it.getAttribute("data-select");
        var scope = document.querySelector(
          group.getAttribute("data-select-group"),
        );
        if (scope && target)
          scope.querySelectorAll("[data-view]").forEach(function (v) {
            v.hidden = v.getAttribute("data-view") !== target;
          });
      });
    });
  });
})();
