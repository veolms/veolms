import { useBrand } from "../store/academyBrand";
import { editorSignInStateSchema } from "@veolms/contracts";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { buildLoginPath } from "../routing/routeAccess";
import { useCurrentUser } from "../services/auth";
import { useStartEditorSignIn } from "../services/editor";
import { EditorCard } from "./EditorCard";
import {
  buildEditorSignInLink,
  EDITORS,
  editorExtensionFor,
  editorFor,
  type EditorApp,
} from "./editorLink";

/**
 * Where the extension sends a learner to sign it in: they confirm, the site
 * makes a one-time code, and the browser opens the editor with it. The
 * extension's `state` (from the address) goes back in the link as it came, so
 * it can tell its own sign-in from a link someone made up; a value of any
 * other shape is dropped. `app` names the editor the extension runs in: a
 * known one is the only button, until "Use another editor".
 */
export function EditorConnectPage() {
  const { name: academy } = useBrand();
  const navigate = useNavigate();
  const location = useLocation();
  const currentUser = useCurrentUser();
  const startSignIn = useStartEditorSignIn();
  const [opened, setOpened] = useState<string | null>(null);
  const [anotherEditor, setAnotherEditor] = useState(false);
  const params = new URLSearchParams(location.search);
  const cameFrom = anotherEditor ? undefined : editorFor(params.get("app"));
  const stateParam = params.get("state");
  const state = editorSignInStateSchema.safeParse(stateParam).success
    ? (stateParam ?? undefined)
    : undefined;

  useEffect(() => {
    if (currentUser.isSuccess && !currentUser.data) {
      void navigate(buildLoginPath(location.pathname + location.search), {
        replace: true,
      });
    }
  }, [
    currentUser.isSuccess,
    currentUser.data,
    location.pathname,
    location.search,
    navigate,
  ]);

  if (currentUser.isError) {
    return (
      <EditorCard
        title="We couldn't check your sign-in"
        note="Check your connection and try again."
      >
        <Button variant="quiet" onClick={() => void currentUser.refetch()}>
          Try again
        </Button>
      </EditorCard>
    );
  }

  if (!currentUser.data) {
    return (
      <main className="min-h-dvh">
        <CenteredLoadingSpinner
          className="min-h-dvh"
          label="Checking your sign-in"
        />
      </main>
    );
  }

  const extensionName = editorExtensionFor(window.location.origin).name;

  const connect = (app: EditorApp, name: string) =>
    startSignIn.mutate(undefined, {
      onSuccess: ({ code }) => {
        setOpened(name);
        window.location.assign(
          buildEditorSignInLink(app, window.location.origin, code, state),
        );
      },
    });

  return (
    <EditorCard
      title={`Connect ${cameFrom?.name ?? EDITORS.map(({ name }) => name).join(" or ")} to ${academy}?`}
      note={`The ${extensionName} extension will be signed in as you and can open your courses in the editor. It is signed out by "Sign out all other devices" on the website and by Sign out inside the extension.`}
    >
      <div className="flex flex-wrap justify-center gap-3">
        {(cameFrom ? [cameFrom] : EDITORS).map(({ app, name }) => (
          <Button
            key={app}
            variant={cameFrom || app === "vscode" ? "primary" : "helper"}
            disabled={startSignIn.isPending}
            onClick={() => connect(app, name)}
          >
            Connect {name}
          </Button>
        ))}
        {cameFrom ? (
          <Button variant="quiet" onClick={() => setAnotherEditor(true)}>
            Use another editor
          </Button>
        ) : null}
      </div>
      {startSignIn.isError ? (
        <p role="alert" className="m-0 max-w-md text-sm text-(--danger)">
          {startSignIn.error.message}
        </p>
      ) : null}
      {opened ? (
        <p role="status" className="m-0 max-w-md text-sm text-(--muted)">
          Opening {opened}. If nothing happens, check that the {extensionName}{" "}
          extension is installed, then press the button again.
        </p>
      ) : null}
    </EditorCard>
  );
}
