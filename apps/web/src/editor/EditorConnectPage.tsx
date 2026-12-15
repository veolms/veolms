import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { productName } from "../routing/routeDescriptors";
import { buildLoginPath } from "../routing/routeAccess";
import { useCurrentUser } from "../services/auth";
import { useStartEditorSignIn } from "../services/editor";
import { EditorCard } from "./EditorCard";
import { buildEditorSignInLink, type EditorApp } from "./editorLink";

const EDITORS: { app: EditorApp; name: string }[] = [
  { app: "vscode", name: "VS Code" },
  { app: "antigravity", name: "Antigravity" },
];

/**
 * Where the extension sends a learner to sign it in: they confirm, the site
 * makes a one-time code, and the browser opens the editor with it.
 */
export function EditorConnectPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const currentUser = useCurrentUser();
  const startSignIn = useStartEditorSignIn();
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    if (currentUser.isSuccess && !currentUser.data) {
      void navigate(buildLoginPath(location.pathname), { replace: true });
    }
  }, [currentUser.isSuccess, currentUser.data, location.pathname, navigate]);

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

  const connect = (app: EditorApp, name: string) =>
    startSignIn.mutate(undefined, {
      onSuccess: ({ code }) => {
        setOpened(name);
        window.location.assign(
          buildEditorSignInLink(app, window.location.origin, code),
        );
      },
    });

  return (
    <EditorCard
      title={`Connect VS Code to ${productName}?`}
      note="The VeoLMS extension will be signed in as you and can open your courses in the editor. You can sign it out any time from your active sessions."
    >
      <div className="flex flex-wrap justify-center gap-3">
        {EDITORS.map(({ app, name }) => (
          <Button
            key={app}
            variant={app === "vscode" ? "primary" : "helper"}
            disabled={startSignIn.isPending}
            onClick={() => connect(app, name)}
          >
            Connect {name}
          </Button>
        ))}
      </div>
      {startSignIn.isError ? (
        <p role="alert" className="m-0 max-w-md text-sm text-(--danger)">
          {startSignIn.error.message}
        </p>
      ) : null}
      {opened ? (
        <p role="status" className="m-0 max-w-md text-sm text-(--muted)">
          Opening {opened}. If nothing happens, check that the VeoLMS extension
          is installed, then press the button again.
        </p>
      ) : null}
    </EditorCard>
  );
}
