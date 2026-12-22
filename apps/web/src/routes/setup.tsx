import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { SetupStorageProvider } from "@veolms/contracts";
import { AuthBrandMark } from "../auth/AuthBrandPanel";
import { AuthProgress } from "../auth/AuthProgress";
import {
  LoginDivider,
  LoginFieldError,
  LoginHeading,
  LoginSubmitButton,
  loginInputClasses,
  loginLabelClasses,
  loginQuietLinkClasses,
} from "../auth/LoginCardParts";
import { AUTH_CARD_HEADING_ID } from "../auth/authFlow";
import { APP_HOME_PATH } from "../routing/routeAccess";
import { authService } from "../services/auth/auth.service";

type SetupStep = "loading" | "token" | "account" | "storage" | "done";
type CloudProvider = "s3" | "gcs" | "spaces";

const CLOUD_PROVIDERS: Array<{
  id: CloudProvider;
  label: string;
  defaultRegion: string;
  regionHint: string;
}> = [
  {
    id: "s3",
    label: "Amazon S3",
    defaultRegion: "us-east-1",
    regionHint: "e.g. us-east-1, ap-south-1",
  },
  {
    id: "gcs",
    label: "Google Cloud Storage",
    defaultRegion: "auto",
    regionHint: "e.g. auto or us",
  },
  {
    id: "spaces",
    label: "DigitalOcean Spaces",
    defaultRegion: "nyc3",
    regionHint: "e.g. nyc3, blr1, sgp1",
  },
];

function readHashSetupKey(): string {
  if (typeof window === "undefined") return "";
  const hash = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(hash);
  const key = params.get("key")?.trim() || "";
  if (key && window.history?.replaceState) {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  }
  return key;
}

export default function SetupRoute() {
  const navigate = useNavigate();
  const [step, setStep] = useState<SetupStep>("loading");
  const [setupKey, setSetupKey] = useState("");
  const [idServiceAvailable, setIdServiceAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Academy & Admin
  const [academyName, setAcademyName] = useState("VeoLMS");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Step 2: Storage (VeoLMS Media vs Own Cloud Storage)
  const [storageMode, setStorageMode] = useState<"veolms_media" | "own">(
    "veolms_media",
  );
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>("s3");
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("auto");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");

  useEffect(() => {
    let active = true;
    const hashKey = readHashSetupKey();

    async function init() {
      try {
        const status = await authService.getSetupStatus();
        if (!active) return;
        if (status.setupCompleted) {
          navigate(APP_HOME_PATH, { replace: true });
          return;
        }
        setAcademyName(status.academyName || "VeoLMS");
        setIdServiceAvailable(status.idServiceAvailable);

        if (hashKey) {
          setSetupKey(hashKey);
          await authService.verifySetupToken(hashKey);
          if (!active) return;
          setStep("account");
        } else {
          setStep("token");
        }
      } catch (err) {
        if (!active) return;
        setError(
          (err as { message?: string })?.message ||
            "Could not verify the setup link. Enter your setup key below.",
        );
        setStep("token");
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleVerifyKey = async (event: FormEvent) => {
    event.preventDefault();
    if (!setupKey.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      await authService.verifySetupToken(setupKey.trim());
      setStep("account");
    } catch (err) {
      setError((err as { message?: string })?.message || "Invalid setup key.");
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleStart = async () => {
    if (!termsAccepted) {
      setError("Please accept the Terms of Service and Privacy Policy first.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { url } = await authService.startGoogleSetup(setupKey.trim());
      window.location.href = url;
    } catch (err) {
      setError(
        (err as { message?: string })?.message ||
          "Could not start Google sign-in.",
      );
      setBusy(false);
    }
  };

  const handleCreateAdmin = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!termsAccepted) {
      setError("Please accept the Terms of Service and Privacy Policy.");
      return;
    }
    if (!adminName.trim() || !adminEmail.trim()) {
      setError("Enter your name and email address.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await authService.registerCreator({
        name: adminName.trim(),
        email: adminEmail.trim(),
      });
      await authService.configureAcademy({
        name: academyName.trim() || "VeoLMS",
      });
      setStep("storage");
    } catch (err) {
      setError(
        (err as { message?: string })?.message ||
          "Could not create your administrator account.",
      );
    } finally {
      setBusy(false);
    }
  };

  const selectStorageMode = (mode: "veolms_media" | "own") => {
    setError(null);
    setStorageMode(mode);
    if (mode === "veolms_media") {
      setRegion("auto");
    } else {
      const info = CLOUD_PROVIDERS.find((p) => p.id === cloudProvider);
      setRegion(info?.defaultRegion ?? "us-east-1");
    }
  };

  const selectCloudProvider = (next: CloudProvider) => {
    setError(null);
    setCloudProvider(next);
    const info = CLOUD_PROVIDERS.find((p) => p.id === next);
    setRegion(info?.defaultRegion ?? "us-east-1");
  };

  const finishSetup = async () => {
    await authService.finalizeSetup();
    setStep("done");
    navigate(APP_HOME_PATH, { replace: true });
  };

  const handleSaveStorage = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!bucket.trim() || !accessKeyId.trim() || !secretAccessKey.trim()) {
      setError("Please fill in all storage credentials, or skip for now.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const provider: SetupStorageProvider =
        storageMode === "veolms_media" ? "veolms_media" : cloudProvider;
      await authService.configureSetupStorage({
        provider,
        region: region.trim() || "auto",
        bucket: bucket.trim(),
        accessKeyId: accessKeyId.trim(),
        secretAccessKey: secretAccessKey.trim(),
      });
      await finishSetup();
    } catch (err) {
      setError(
        (err as { message?: string })?.message ||
          "Could not connect to that storage bucket.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSkipStorage = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await finishSetup();
    } catch (err) {
      setError(
        (err as { message?: string })?.message ||
          "Could not finalize academy setup.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (step === "loading" || step === "done") {
    return (
      <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
        <AuthProgress
          detail={
            step === "done"
              ? "Opening your academy."
              : "Checking your setup link."
          }
          title={step === "done" ? "All set" : "Preparing setup"}
        />
      </section>
    );
  }

  return (
    <section aria-labelledby={AUTH_CARD_HEADING_ID} className="auth-card">
      <div className="flex w-full flex-col gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <AuthBrandMark />
          {step === "token" ? (
            <LoginHeading
              centered
              title="Unlock academy setup"
              subtitle="Paste the setup key from your server terminal to begin."
            />
          ) : step === "account" ? (
            <LoginHeading
              centered
              title="Set up your academy"
              subtitle="Step 1 of 2 · Name your academy and create the owner account."
            />
          ) : (
            <LoginHeading
              centered
              title="Connect media storage"
              subtitle="Step 2 of 2 · Choose where videos and course files are stored."
            />
          )}
        </div>

        {step === "token" ? (
          <form className="flex flex-col gap-3.5" onSubmit={handleVerifyKey}>
            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-key-input">
                Setup key
              </label>
              <input
                className={loginInputClasses}
                id="setup-key-input"
                onChange={(e) => setSetupKey(e.target.value)}
                placeholder="veo_setup_..."
                required
                type="password"
                value={setupKey}
              />
            </div>
            {error ? (
              <LoginFieldError id="setup-token-error">{error}</LoginFieldError>
            ) : null}
            <LoginSubmitButton
              busy={busy}
              busyLabel="Verifying…"
              label="Continue"
            />
          </form>
        ) : null}

        {step === "account" ? (
          <form
            className="flex flex-col gap-3.5"
            noValidate
            onSubmit={handleCreateAdmin}
          >
            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-academy-name">
                Academy name
              </label>
              <input
                className={loginInputClasses}
                id="setup-academy-name"
                onChange={(e) => setAcademyName(e.target.value)}
                placeholder="VeoLMS"
                type="text"
                value={academyName}
              />
            </div>

            <label className="flex items-start gap-2.5 text-[0.8125rem] leading-5 text-(--muted)">
              <input
                checked={termsAccepted}
                className="mt-0.5 size-4 accent-(--accent)"
                onChange={(e) => setTermsAccepted(e.target.checked)}
                type="checkbox"
              />
              <span>
                I agree to the{" "}
                <a
                  className="underline hover:text-(--text)"
                  href="https://veolms.org/terms"
                  rel="noreferrer"
                  target="_blank"
                >
                  Terms of Service
                </a>{" "}
                and{" "}
                <a
                  className="underline hover:text-(--text)"
                  href="https://veolms.org/privacy"
                  rel="noreferrer"
                  target="_blank"
                >
                  Privacy Policy
                </a>
                .
              </span>
            </label>

            {idServiceAvailable ? (
              <>
                <button
                  className="w-full rounded-xl border border-(--border) bg-(--surface) px-4 py-2.5 text-sm font-semibold text-(--text) transition hover:bg-(--surface-muted)"
                  disabled={busy}
                  onClick={handleGoogleStart}
                  type="button"
                >
                  Continue with Google
                </button>
                <LoginDivider />
              </>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-admin-name">
                Your name
              </label>
              <input
                className={loginInputClasses}
                id="setup-admin-name"
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Ada Lovelace"
                required
                type="text"
                value={adminName}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-admin-email">
                Your email
              </label>
              <input
                className={loginInputClasses}
                id="setup-admin-email"
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="you@example.com"
                required
                type="email"
                value={adminEmail}
              />
            </div>

            {error ? (
              <LoginFieldError id="setup-account-error">
                {error}
              </LoginFieldError>
            ) : null}

            <LoginSubmitButton
              busy={busy}
              busyLabel="Creating academy…"
              label="Continue to media storage"
            />
          </form>
        ) : null}

        {step === "storage" ? (
          <form
            className="flex flex-col gap-3.5"
            noValidate
            onSubmit={handleSaveStorage}
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                className={`rounded-xl border p-3 text-left transition ${
                  storageMode === "veolms_media"
                    ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
                    : "border-(--border) bg-(--surface)"
                }`}
                onClick={() => selectStorageMode("veolms_media")}
                type="button"
              >
                <div className="text-sm font-semibold text-(--text)">
                  VeoLMS Media
                </div>
                <div className="mt-0.5 text-xs text-(--muted)">
                  Recommended · Video &amp; files
                </div>
              </button>

              <button
                className={`rounded-xl border p-3 text-left transition ${
                  storageMode === "own"
                    ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
                    : "border-(--border) bg-(--surface)"
                }`}
                onClick={() => selectStorageMode("own")}
                type="button"
              >
                <div className="text-sm font-semibold text-(--text)">
                  Cloud Storage
                </div>
                <div className="mt-0.5 text-xs text-(--muted)">
                  S3, Google Cloud, DO
                </div>
              </button>
            </div>

            {storageMode === "own" ? (
              <div className="flex flex-col gap-1.5">
                <label className={loginLabelClasses} htmlFor="setup-provider">
                  Provider
                </label>
                <select
                  className={loginInputClasses}
                  id="setup-provider"
                  onChange={(e) =>
                    selectCloudProvider(e.target.value as CloudProvider)
                  }
                  value={cloudProvider}
                >
                  {CLOUD_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-bucket">
                {storageMode === "veolms_media" ? "Library ID" : "Bucket name"}
              </label>
              <input
                className={loginInputClasses}
                id="setup-bucket"
                onChange={(e) => setBucket(e.target.value)}
                placeholder={
                  storageMode === "veolms_media"
                    ? "my-library-id"
                    : "my-academy-bucket"
                }
                type="text"
                value={bucket}
              />
            </div>

            {storageMode === "own" ? (
              <div className="flex flex-col gap-1.5">
                <label className={loginLabelClasses} htmlFor="setup-region">
                  Region
                </label>
                <input
                  className={loginInputClasses}
                  id="setup-region"
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder={
                    CLOUD_PROVIDERS.find((p) => p.id === cloudProvider)
                      ?.regionHint ?? "us-east-1"
                  }
                  type="text"
                  value={region}
                />
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-access-key">
                Access Key ID
              </label>
              <input
                className={loginInputClasses}
                id="setup-access-key"
                onChange={(e) => setAccessKeyId(e.target.value)}
                placeholder="Access Key"
                type="text"
                value={accessKeyId}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className={loginLabelClasses} htmlFor="setup-secret-key">
                Secret Access Key
              </label>
              <input
                className={loginInputClasses}
                id="setup-secret-key"
                onChange={(e) => setSecretAccessKey(e.target.value)}
                placeholder="Secret Key"
                type="password"
                value={secretAccessKey}
              />
            </div>

            {error ? (
              <LoginFieldError id="setup-storage-error">
                {error}
              </LoginFieldError>
            ) : null}

            <LoginSubmitButton
              busy={busy}
              busyLabel="Testing & saving…"
              label="Test & Finish Setup"
            />

            <button
              className={loginQuietLinkClasses}
              disabled={busy}
              onClick={handleSkipStorage}
              type="button"
            >
              Skip for now
            </button>
          </form>
        ) : null}
      </div>
    </section>
  );
}
