import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { LoginResponse } from "@veolms/contracts";
import { AuthProgress } from "../auth/AuthProgress";
import { AuthBrandMark } from "../auth/AuthBrandPanel";
import { AUTH_CARD_HEADING_ID } from "../auth/authFlow";
import { OtpCodeInput } from "../auth/OtpCodeInput";
import { getAuthRouteMeta } from "../routing/routeDescriptors";
import { getSiteName, useSiteName } from "../site/siteName";
import { resolvePostAuthPath } from "../auth/postAuthNavigation";
import {
  clearOauthHandoff,
  isReturningToOauthDialog,
  OAUTH_CALLBACK_PATH,
  oauthLinkRouterState,
  readOauthHandoff,
  readOauthLinkHandoff,
  type OauthLinkHandoff,
} from "../auth/oauthFlow";
import { rememberGoogleSignIn } from "../auth/lastGoogleAccount";
import {
  isOauthLinkChallenge,
  useConfirmOauthLink,
  useOauthLogin,
} from "../services/auth";
import { authStore } from "../store/auth.store";

export function meta() {
  return Object.entries(
    getAuthRouteMeta(
      "Authenticating",
      `Completing authentication with ${getSiteName()}.`,
    ),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

// Reasons the API refuses Google sign-in. The learner sees generic copy; the
// code only picks it.
const GOOGLE_REFUSAL_CODES = new Set([
  "GOOGLE_SIGN_IN_UNAVAILABLE",
  "GOOGLE_ACCOUNT_MISMATCH",
]);
const GOOGLE_UNAVAILABLE_MESSAGE =
  "Google sign-in isn't available right now. Use your email to continue.";

const LINK_CODE_FIELD_ID = "oauth-link-code";
const LINK_CODE_ERROR_ID = "oauth-link-code-error";

/** What the code form says when the code is refused. */
function linkCodeErrorMessage(error: { code?: string; message?: string }) {
  if (error.code === "INVALID_CODE") {
    return "That code isn't right, or it has expired. Check the email and try again.";
  }
  if (error.code === "LINK_CHALLENGE_EXPIRED") {
    return "This code has expired. Sign in with Google again, or use your email.";
  }
  if (error.code && GOOGLE_REFUSAL_CODES.has(error.code)) {
    return GOOGLE_UNAVAILABLE_MESSAGE;
  }
  return error.message || "We couldn't check the code. Please try again.";
}

/**
 * A Google sign-in that matched an account whose email was never proven
 * here: the code emailed to that account confirms it, and then signs in.
 */
function OauthLinkCodeForm({
  held,
  onSignedIn,
}: {
  held: OauthLinkHandoff;
  onSignedIn: (response: LoginResponse) => void;
}) {
  const confirmLink = useConfirmOauthLink();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const verifying = confirmLink.isPending;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verifying) return;
    if (!/^\d{6}$/u.test(code)) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
    setError(null);
    confirmLink
      .mutateAsync({ challengeId: held.challengeId, code })
      .then(onSignedIn)
      .catch((err: unknown) => {
        setError(linkCodeErrorMessage(err as { code?: string }));
      });
  };

  return (
    <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
      <AuthBrandMark />
      <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
        Check your email
      </h1>
      <p className="auth-card__subheading">
        Enter the code we sent to {held.maskedEmail}
      </p>

      <div className="auth-card__form-slot" style={{ marginTop: "1.5rem" }}>
        <form className="auth-form" noValidate onSubmit={submit}>
          <div className="auth-form__field">
            <label className="auth-form__label" htmlFor={LINK_CODE_FIELD_ID}>
              6-digit code
            </label>
            <OtpCodeInput
              autoFocus
              describedBy={error === null ? undefined : LINK_CODE_ERROR_ID}
              disabled={verifying}
              id={LINK_CODE_FIELD_ID}
              invalid={error !== null}
              label="6-digit code"
              look="login"
              onChange={(value) => {
                setCode(value);
                if (error !== null) setError(null);
              }}
              value={code}
            />
            {error === null ? null : (
              <p
                className="auth-form__error"
                id={LINK_CODE_ERROR_ID}
                role="alert"
              >
                {error}
              </p>
            )}
          </div>

          <button
            aria-busy={verifying}
            className="auth-form__submit"
            disabled={verifying}
            type="submit"
          >
            <span className="auth-form__submit-label">
              {verifying ? "Verifying…" : "Verify"}
            </span>
          </button>
        </form>

        <Link className="auth-two-factor__alternate" replace to="/login">
          Use email instead
        </Link>
      </div>
    </section>
  );
}

export default function AuthCallbackRoute() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const oauthLoginMutation = useOauthLogin();
  const siteName = useSiteName();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // In a sign-in window whose opener took the code over: it is closing.
  const [handedOff, setHandedOff] = useState(false);
  // The failure is Google being refused: the way back says to use email.
  const [emailInstead, setEmailInstead] = useState(false);
  // The sign-in was held for the code emailed to the account.
  const [heldLink, setHeldLink] = useState<OauthLinkHandoff | null>(null);
  const executedRef = useRef(false);

  useEffect(() => {
    if (executedRef.current) return;
    executedRef.current = true;

    // The login dialog's sign-in was held for a code: it is asked for here.
    const handedLink = readOauthLinkHandoff(location.state);
    if (handedLink) {
      setHeldLink(handedLink);
      return;
    }

    // The head script is already replacing this document with the page
    // whose login pop-up exchanges the code.
    if (isReturningToOauthDialog()) return;

    const popupHandoff = window.__VEO_OAUTH_POPUP__;
    if (popupHandoff) {
      // The page that opened this window exchanges the code; doing it here
      // too would spend it twice. Only when that page never answered does
      // this window sign in by itself.
      void popupHandoff.then((tookOver) => {
        if (tookOver) setHandedOff(true);
        else completeSignIn();
      });
      return;
    }
    completeSignIn();

    function completeSignIn() {
      const code = searchParams.get("code") ?? searchParams.get("token");
      const state = searchParams.get("state") ?? undefined;
      const error = searchParams.get("error");
      const errorDescription = searchParams.get("error_description");

      if (error) {
        clearOauthHandoff();
        setErrorMessage(
          errorDescription || "Authentication was cancelled or failed.",
        );
        return;
      }

      if (!code) {
        clearOauthHandoff();
        setErrorMessage(
          "No authorization code was returned. Please try again.",
        );
        return;
      }

      const redirectUri = `${window.location.origin}/auth/callback`;
      // Usually this tab's own; in an installed app that Chrome handed the
      // provider's answer to, the copy the sign-in's tab shared.
      const { provider: storedProvider, returnTo } = readOauthHandoff();
      if (!storedProvider) {
        clearOauthHandoff();
        setErrorMessage(
          "We could not identify the OAuth provider. Please restart sign-in.",
        );
        return;
      }

      // OAuth login is also the account-provisioning path. The API creates a
      // missing account or links an existing email account before returning the
      // authenticated session cookie.
      oauthLoginMutation
        .mutateAsync({
          provider: storedProvider,
          code,
          state,
          redirectUri,
        })
        .then((response) => {
          clearOauthHandoff();
          if (isOauthLinkChallenge(response)) {
            // Kept in the page's own state too, so a reload still asks for
            // the code (and the spent provider code leaves the address).
            const { oauthLink } = oauthLinkRouterState(
              storedProvider,
              response,
              returnTo,
            );
            setHeldLink(oauthLink);
            navigate(OAUTH_CALLBACK_PATH, {
              replace: true,
              state: { oauthLink },
            });
            return;
          }
          if (storedProvider === "google") rememberGoogleSignIn(response.user);
          authStore.setUser(response.user);
          navigate(resolvePostAuthPath(response, returnTo), { replace: true });
        })
        .catch((err: unknown) => {
          clearOauthHandoff();
          const errorObj = err as { message?: string; code?: string };
          if (errorObj?.code && GOOGLE_REFUSAL_CODES.has(errorObj.code)) {
            setErrorMessage(GOOGLE_UNAVAILABLE_MESSAGE);
            setEmailInstead(true);
            return;
          }
          const message =
            errorObj?.message || "Authentication failed. Please try again.";
          setErrorMessage(message);
        });
    }
  }, [searchParams, location.state, navigate, oauthLoginMutation]);

  if (heldLink) {
    return (
      <OauthLinkCodeForm
        held={heldLink}
        onSignedIn={(response) => {
          // As a Google sign-in that needed no code finishes.
          if (heldLink.provider === "google") {
            rememberGoogleSignIn(response.user);
          }
          authStore.setUser(response.user);
          navigate(resolvePostAuthPath(response, heldLink.returnTo), {
            replace: true,
          });
        }}
      />
    );
  }

  if (handedOff) {
    return (
      <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
        <AuthProgress
          detail="You can close this window if it stays open."
          title={`Continuing in ${siteName}`}
        />
      </section>
    );
  }

  if (!errorMessage) {
    return (
      <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
        <AuthProgress
          detail="Verifying your account and opening a secure session."
          title="Signing you in"
        />
      </section>
    );
  }

  return (
    <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
      <AuthBrandMark />
      <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
        Authentication Failed
      </h1>
      <p className="auth-card__subheading">{errorMessage}</p>

      <div className="auth-card__form-slot" style={{ marginTop: "1.5rem" }}>
        <button
          className="auth-form__submit"
          onClick={() => navigate("/login", { replace: true })}
          type="button"
        >
          <span className="auth-form__submit-label">
            {emailInstead ? "Use email instead" : "Back to Login"}
          </span>
        </button>
      </div>
    </section>
  );
}
