import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AuthBrandMark } from "../auth/AuthBrandPanel";
import { AuthProgress } from "../auth/AuthProgress";
import { AUTH_CARD_HEADING_ID } from "../auth/authFlow";
import { LoginHeading, LoginSubmitButton } from "../auth/LoginCardParts";
import {
  SetupAccountStep,
  type SetupAccount,
} from "../auth/setup/SetupAccountStep";
import { SetupKeyStep } from "../auth/setup/SetupKeyStep";
import {
  SetupStorageStep,
  type SetupStorage,
} from "../auth/setup/SetupStorageStep";
import { APP_HOME_PATH } from "../routing/routeAccess";
import { getAuthRouteMeta, productName } from "../routing/routeDescriptors";
import { useSetupStatus, useVerifySetupToken } from "../services/auth";

export function meta() {
  const { title, description } = getAuthRouteMeta(
    "Academy setup",
    `Set up your ${productName} academy.`,
  );
  return [
    { title },
    { name: "description", content: description },
    { name: "robots", content: "noindex" },
  ];
}

// Outside React: it is gone from the address after the first read, and
// StrictMode reads twice.
let linkKey = "";

/** The key from `/setup#key=`, taken off the address bar before any request. */
function takeLinkKey(): string {
  if (typeof window === "undefined") return "";
  const key = new URLSearchParams(window.location.hash.slice(1))
    .get("key")
    ?.trim();
  if (key) {
    linkKey = key;
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
  }
  return linkKey;
}

const HEADINGS = {
  key: {
    title: "Unlock academy setup",
    subtitle: "Paste the setup key from your server terminal to begin.",
  },
  account: {
    title: "Set up your academy",
    subtitle: "Step 1 of 2 · Name your academy and create the owner account.",
  },
  storage: {
    title: "Connect storage",
    subtitle: "Step 2 of 2 · Choose where videos and course files are stored.",
  },
};

export default function SetupRoute() {
  const [hashKey] = useState(takeLinkKey);
  const [searchParams, setSearchParams] = useSearchParams();
  const [googleFailed] = useState(
    () => searchParams.get("google") === "failed",
  );
  const status = useSetupStatus();
  const linkVerify = useVerifySetupToken();
  const verifyLink = linkVerify.mutate;
  const linkTried = useRef(false);
  const [setupKey, setSetupKey] = useState(hashKey);
  const [wasUnlocked, setWasUnlocked] = useState(false);
  const [account, setAccount] = useState<SetupAccount>({
    academyName: null,
    name: "",
    email: "",
    termsAccepted: false,
  });
  const [storage, setStorage] = useState<SetupStorage>({
    own: false,
    provider: "s3",
    endpoint: "",
    bucket: "",
    region: null,
    accessKeyId: "",
    secretAccessKey: "",
  });
  const cardRef = useRef<HTMLElement>(null);

  const data = status.data;
  const completed = data?.setupCompleted === true;
  const unlocked = data?.unlocked === true;
  if (unlocked && !wasUnlocked) setWasUnlocked(true);

  // The key from the link is tried once, when the browser has no session yet.
  const needsLink = Boolean(data && !completed && !unlocked && hashKey);
  const openingLink =
    needsLink && !wasUnlocked && (linkVerify.isIdle || linkVerify.isPending);
  const step =
    !data || completed || openingLink
      ? null
      : !unlocked
        ? "key"
        : data.adminCreated
          ? "storage"
          : "account";

  useEffect(() => {
    if (!needsLink || linkTried.current) return;
    linkTried.current = true;
    verifyLink(hashKey);
  }, [needsLink, hashKey, verifyLink]);

  useEffect(() => {
    if (completed) window.location.replace(APP_HOME_PATH);
  }, [completed]);

  useEffect(() => {
    if (!searchParams.has("google")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("google");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // The first field of each new step.
  useEffect(() => {
    cardRef.current
      ?.querySelector<HTMLElement>(
        "input:not([type=radio]), input:checked, button",
      )
      ?.focus();
  }, [step]);

  if (!step) {
    return (
      <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
        {!data && status.isError ? (
          <form
            className="flex w-full flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void status.refetch();
            }}
          >
            <AuthBrandMark />
            <LoginHeading
              centered
              title="Could not reach your academy"
              subtitle={
                <span role="alert">
                  The server may still be starting. {status.error.message}
                </span>
              }
            />
            <LoginSubmitButton
              busy={status.isFetching}
              busyLabel="Trying…"
              label="Try again"
            />
          </form>
        ) : (
          <AuthProgress
            detail={
              completed ? "Opening your academy." : "Checking your setup link."
            }
            title={completed ? "All set" : "Preparing setup"}
          />
        )}
      </section>
    );
  }

  return (
    <section
      aria-labelledby={AUTH_CARD_HEADING_ID}
      className="auth-card"
      ref={cardRef}
    >
      <div className="flex w-full flex-col gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <AuthBrandMark />
          <LoginHeading centered {...HEADINGS[step]} />
        </div>

        {step === "key" ? (
          <SetupKeyStep
            notice={
              wasUnlocked
                ? "Your setup session ran out. Paste the setup key again to continue."
                : (linkVerify.error?.message ?? null)
            }
            onSetupKeyChange={setSetupKey}
            setupKey={setupKey}
          />
        ) : step === "account" ? (
          <SetupAccountStep
            account={account}
            googleAvailable={data!.idServiceAvailable}
            notice={
              googleFailed
                ? "Google sign-in could not be confirmed. Try again, or use your name and email."
                : null
            }
            onChange={(changes) =>
              setAccount((current) => ({ ...current, ...changes }))
            }
            serverAcademyName={data!.academyName}
          />
        ) : (
          <SetupStorageStep
            configured={data!.storageConfigured}
            onChange={(changes) =>
              setStorage((current) => ({ ...current, ...changes }))
            }
            storage={storage}
          />
        )}
      </div>
    </section>
  );
}
