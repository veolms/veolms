import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";

import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { academyBrand } from "../store/academyBrand";
import { EditorCard } from "./EditorCard";
import { editorExtensionFor, embeddedPagePath } from "./editorLink";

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
    if (path) void navigate(path, { replace: true });
  }, [navigate, path]);

  // A missing or bad `next` says nothing about the sign-in.
  if (!path)
    return (
      <EditorCard
        title="This page cannot open here"
        note={`Open it again from the ${academyBrand().legacy?.name ?? editorExtensionFor(window.location.origin).name} view in your editor.`}
      />
    );

  return (
    <main className="min-h-dvh">
      <CenteredLoadingSpinner className="min-h-dvh" label="Opening the page" />
    </main>
  );
}
