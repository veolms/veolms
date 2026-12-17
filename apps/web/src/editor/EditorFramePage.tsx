import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";

import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { embeddedPagePath } from "./editorLink";

/**
 * The one address the extension's panel loads (`/editor/frame?embed=editor&
 * next=<page>`). The site's pages are prerendered, so the host cannot give
 * them the headers that let the panel frame them; this page is not
 * prerendered, so it is served with those headers, and then moves on to
 * `next` inside the frame.
 */
export function EditorFramePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const path = embeddedPagePath(searchParams.get("next"));

  useEffect(() => {
    void navigate(path ?? "/editor/signed-out?embed=editor", {
      replace: true,
    });
  }, [navigate, path]);

  return (
    <main className="min-h-dvh">
      <CenteredLoadingSpinner className="min-h-dvh" label="Opening the page" />
    </main>
  );
}
