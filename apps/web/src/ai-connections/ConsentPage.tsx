import "../auth/auth.css";
import {
  aiConsentPreviewRequestSchema,
  type AiConsentPreviewRequest,
} from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";

import { useAuthAppearance } from "../auth/useAuthAppearance";
import { loginButtonClasses } from "../auth/LoginCardParts";
import { AppLoadingScreen } from "../bootstrap/AppLoadingScreen";
import { AuthPageFrame } from "../auth/AuthPageFrame";
import { cn } from "../lib/utils";
import {
  APP_HOME_PATH,
  buildLoginPath,
  buildMfaChallengePath,
  resolveSessionAccess,
} from "../routing/routeAccess";
import { productName } from "../routing/routeDescriptors";
import { useAiConsentPreview } from "../services/ai-connections";
import { cancelPendingLogin, useCurrentUser } from "../services/auth";
import { hasAdminRole } from "../shell/workspaceRole";
import { isPendingMfaLoginAbandoned } from "../store/pendingMfaLogin";
import { ConsentCard, ConsentStop } from "./consentParts";
import { ConsentForm } from "./ConsentForm";

/** The app's request, read from the address; null when it is not one. */
function readAsk(search: string): AiConsentPreviewRequest | null {
  const params = new URLSearchParams(search);
  const read = (name: string) => params.get(name) ?? undefined;
  const ask = aiConsentPreviewRequestSchema.safeParse({
    clientId: read("client_id"),
    redirectUri: read("redirect_uri"),
    codeChallenge: read("code_challenge"),
    codeChallengeMethod: read("code_challenge_method"),
    scope: read("scope"),
    resource: read("resource"),
    state: read("state"),
  });
  return ask.success ? ask.data : null;
}

/**
 * "Allow this app?": where an AI app's sign-in sends its person. They see
 * who asks, where the answer goes and what the app may do, prove it is them,
 * and go back to the app. A request that is not valid never leads back.
 */
export function ConsentPage() {
  useAuthAppearance();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname, search } = useLocation();
  const currentUser = useCurrentUser();
  const user = currentUser.data;
  const access = resolveSessionAccess({ user, isAuthenticated: false });
  const ask = useMemo(() => readAsk(search), [search]);
  const preview = useAiConsentPreview(
    access.isSessionReady ? user?.id : undefined,
    ask,
  );

  // Signed out, or still owing the second step: that first, then back here
  // with the whole address (as AcademyRouteGuard does for its pages).
  useEffect(() => {
    if (!currentUser.isSuccess || access.isSessionReady) return;
    if (user && isPendingMfaLoginAbandoned(user)) {
      void cancelPendingLogin(queryClient);
      return;
    }
    const here = pathname + search;
    void navigate(user ? buildMfaChallengePath(here) : buildLoginPath(here), {
      replace: true,
    });
  }, [
    access.isSessionReady,
    currentUser.isSuccess,
    navigate,
    pathname,
    queryClient,
    search,
    user,
  ]);

  const failed = currentUser.isError ? currentUser : preview;
  const refused =
    preview.error?.status === 400 || preview.error?.status === 404;

  if (access.isSessionReady && (!ask || refused)) {
    return (
      <ConsentStop
        title="This request is not valid"
        note={`${productName} cannot tell which app sent you here, so nothing was allowed and you are not sent back. Close this page and start again in the app.`}
        to={APP_HOME_PATH}
        action={`Go to ${productName}`}
      />
    );
  }

  if (failed.error) {
    return (
      <ConsentCard
        title="We couldn't check this request"
        note={failed.error.message}
      >
        <button
          className={cn(loginButtonClasses.base, loginButtonClasses.primary)}
          disabled={failed.isFetching}
          onClick={() => void failed.refetch()}
          type="button"
        >
          Try again
        </button>
      </ConsentCard>
    );
  }

  if (!user || !ask || !preview.data) {
    return (
      <AuthPageFrame>
        <AppLoadingScreen variant="embedded" />
      </AuthPageFrame>
    );
  }

  const app = preview.data;
  const inApp = app.checked ? app.appName : "the app";

  switch (app.eligibility) {
    case "not_staff":
      return (
        <ConsentStop
          title="Connected apps are for staff"
          note="You are signed in with a learner account, so an AI app cannot be connected to it. Nothing was allowed."
          to={APP_HOME_PATH}
          action={`Go to ${productName}`}
        />
      );
    case "needs_mfa":
      return (
        <ConsentStop
          title={
            <>
              Set up <span className="whitespace-nowrap">two-factor</span>{" "}
              <span className="whitespace-nowrap">sign-in first</span>
            </>
          }
          note={`An AI app can only be connected to an account with a passkey or an authenticator app. Set one up, then start again in ${inApp}.`}
          to="/settings/security"
          action="Open Privacy & Security"
        />
      );
    case "switched_off":
      return hasAdminRole(user.roles) ? (
        <ConsentStop
          title="Connected AI apps are turned off"
          note={`You can turn them on in Platform, under Security. Then start again in ${inApp}.`}
          to="/platform/security"
          action="Open Platform, Security"
        />
      ) : (
        <ConsentStop
          title="Connected AI apps are turned off"
          note={`An admin can turn them on in Platform, under Security. Then start again in ${inApp}.`}
          to={APP_HOME_PATH}
          action={`Go to ${productName}`}
        />
      );
    case "ok":
      return <ConsentForm app={app} ask={ask} user={user} />;
  }
}
