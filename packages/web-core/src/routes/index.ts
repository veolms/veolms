import { route, type RouteConfigEntry } from "@veolms/plugin-sdk";

import { getAcademyRoutes } from "./academy.routes.ts";
import { getAuthRoutes } from "./auth.routes.ts";
import { getPublicRoutes } from "./public.routes.ts";

export * from "./academy.routes.ts";
export * from "./auth.routes.ts";
export * from "./public.routes.ts";

export function getCoreRoutes(): RouteConfigEntry[] {
  return [
    getAcademyRoutes(),
    getAuthRoutes(),
    ...getPublicRoutes(),
    // A live class: a page of its own, outside the academy layout, so the
    // class window has no sidebar and loads none of the app shell.
    route(
      "workshops/:workshopSlug/live/:sessionId",
      "routes/workshops/live.tsx",
      { id: "workshop-live", caseSensitive: true },
    ),
    // "Allow this app?": where an AI app's sign-in sends its person. Never
    // prerendered, so the Worker answers it and forbids framing it.
    route("connect", "routes/connect.tsx", {
      id: "ai-app-consent",
      caseSensitive: true,
    }),
    // The VS Code extension's sign-in (docs/superpowers/plans/
    // 2026-12-15-vscode-extension-phase-1.md): single-card pages with no shell.
    route("editor/connect", "routes/editor/connect.tsx", {
      id: "editor-connect",
      caseSensitive: true,
    }),
    route("editor/signed-out", "routes/editor/signed-out.tsx", {
      id: "editor-signed-out",
      caseSensitive: true,
    }),
    // The only address the extension's panel loads: never prerendered (see
    // staticApplicationPages), so the Worker serves it with the framing headers.
    route("editor/frame", "routes/editor/frame.tsx", {
      id: "editor-frame",
      caseSensitive: true,
    }),
    // A local lab's tests, run and submitted on the page the editor frames
    // (`/editor/frame?next=/editor/lab-run?assignment=…`); never prerendered.
    route("editor/lab-run", "routes/editor/lab-run.tsx", {
      id: "editor-lab-run",
      caseSensitive: true,
    }),
  ];
}
