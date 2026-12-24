import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import "./mfa-setup.css";
import { AuthBrandMark } from "./AuthBrandPanel.tsx";
import { MFA_CONFIG } from "./mfa.config.ts";
import { OtpCodeInput } from "./OtpCodeInput.tsx";
import { MfaQrCode } from "./MfaQrCode.tsx";
import { Icon } from "../icons/Icon.tsx";
import { AUTH_CARD_HEADING_ID, validateOtpCode } from "./authFlow.ts";
import { isPasskeySupported, startPasskeyRegistration } from "./webauthn.ts";
import {
  authKeys,
  useSetupTotp,
  useEnableTotp,
  usePasskeyRegisterOptions,
  usePasskeyRegisterVerify,
} from "../services/auth";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";

export type AdminMfaMethod = "passkey" | "authenticator";

export interface AdminMfaSetupProps {
  onDone: () => void;
  onError: (message: string) => void;
  onClearError: () => void;
  /** Shows a way out on the first screen; the set-up page has no other. */
  onSignOut?: () => void;
}

const STEP_LABELS = {
  chooseMethod: "Secure your account",
  scanQr: "Scan with your authenticator app",
  enterCode: "Verify your authenticator",
  backupCodes: "Save your backup codes",
  passkeyPending: "Continue with passkey",
} as const;

import { downloadBackupCodesTxt } from "./backupCodes.ts";

interface BackupCodesScreenProps {
  codes: string[];
  onContinue: () => void;
}

function BackupCodesScreen({ codes, onContinue }: BackupCodesScreenProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopyFailed(true);
    }
  };

  const handleDownload = () => {
    downloadBackupCodesTxt(codes);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2500);
  };

  return (
    <div className="auth-mfa-setup">
      <AuthBrandMark />
      <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
        Save your backup codes
      </h1>
      <p className="auth-card__subheading">
        Store these codes somewhere safe. Each code can be used once if you ever
        lose access to your passkey or authenticator app.
      </p>

      <div className="auth-card__form-slot">
        <ul className="auth-mfa-setup__backup-codes" aria-label="Backup codes">
          {codes.map((code) => (
            <li key={code} className="auth-mfa-setup__backup-code">
              <code>{code}</code>
            </li>
          ))}
        </ul>

        <div className="auth-mfa-setup__backup-actions">
          <button
            className="auth-mfa-setup__copy-button"
            onClick={copyAll}
            type="button"
          >
            <Icon aria-hidden name="copy" size={16} />
            {copied
              ? "Copied!"
              : copyFailed
                ? "Couldn't copy"
                : "Copy all codes"}
          </button>

          <button
            className="auth-mfa-setup__copy-button"
            onClick={handleDownload}
            type="button"
          >
            <Icon aria-hidden name="download" size={16} />
            {downloaded ? "Downloaded!" : "Download .txt"}
          </button>
        </div>

        <button
          className="auth-form__submit"
          onClick={onContinue}
          type="button"
        >
          <span className="auth-form__submit-label">
            I&apos;ve saved my codes — Continue
          </span>
          <Icon aria-hidden emphasis="bold" name="arrowRight" size={18} />
        </button>
      </div>
    </div>
  );
}

type Screen =
  "chooseMethod" | "totpQr" | "totpVerify" | "backupCodes" | "passkeyPending";

export function AdminMfaSetup({
  onDone,
  onError,
  onClearError,
  onSignOut,
}: AdminMfaSetupProps) {
  const [screen, setScreen] = useState<Screen>("chooseMethod");
  const [totpSecret, setTotpSecret] = useState("");
  const [totpUri, setTotpUri] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [codeError, setCodeError] = useState<string | null>(null);
  const passkeyAttempt = useRef(0);

  const queryClient = useQueryClient();
  const setupTotpMutation = useSetupTotp();
  const enableTotpMutation = useEnableTotp();
  const passkeyOptionsMutation = usePasskeyRegisterOptions();
  // The session is refreshed by this step itself, once any backup codes have
  // been saved (see usePasskeyRegisterVerify).
  const passkeyVerifyMutation = usePasskeyRegisterVerify({
    refreshSession: false,
  });

  const passkeySupported = isPasskeySupported();

  const handleBackupCodesContinue = async () => {
    await queryClient.invalidateQueries({ queryKey: authKeys.me() });
    await queryClient.invalidateQueries({ queryKey: authKeys.sessions() });
    onDone();
  };

  const handleSetupPasskey = async () => {
    onClearError();
    const attempt = ++passkeyAttempt.current;
    setScreen("passkeyPending");
    try {
      const serverOptions = await passkeyOptionsMutation.mutateAsync();
      if (passkeyAttempt.current !== attempt) return;

      const credential = await startPasskeyRegistration(serverOptions);
      if (passkeyAttempt.current !== attempt) return;

      const result = await passkeyVerifyMutation.mutateAsync(credential);

      // From here the passkey is on the account, whatever was pressed since.
      // Backup codes come back when the account had none; they are shown
      // once, so the step waits on that screen and finishes from there.
      if (result.backupCodes?.length) {
        setBackupCodes(result.backupCodes);
        setScreen("backupCodes");
        return;
      }

      await handleBackupCodesContinue();
    } catch (err: unknown) {
      if (passkeyAttempt.current !== attempt) return;

      const errorObj = err as { message?: string };
      const message =
        errorObj?.message ||
        "Passkey registration failed. Please try again or use an authenticator app.";

      if (message === "Passkey registration was cancelled.") {
        onClearError();
      } else {
        onError(message);
      }

      setScreen("chooseMethod");
    }
  };

  const handleSetupTotp = async () => {
    onClearError();
    try {
      const data = await setupTotpMutation.mutateAsync();
      setTotpSecret(data.secret);
      setTotpUri(data.uri);
      setScreen("totpQr");
    } catch (err: unknown) {
      const errorObj = err as { message?: string };
      onError(
        errorObj?.message ||
          "Could not start authenticator setup. Please try again.",
      );
    }
  };

  const submitTotpCode = async (codeToVerify: string) => {
    const validationError = validateOtpCode(codeToVerify);
    if (validationError) {
      setCodeError(validationError);
      return;
    }

    setCodeError(null);
    try {
      const result = await enableTotpMutation.mutateAsync({
        code: codeToVerify,
        secret: totpSecret,
      });
      setBackupCodes(result.backupCodes);
      setScreen("backupCodes");
    } catch (err: unknown) {
      const errorObj = err as { message?: string };
      setCodeError(
        errorObj?.message ||
          "Invalid code. Check your authenticator app and try again.",
      );
    }
  };

  const handleVerifyTotp = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!enableTotpMutation.isPending) {
      void submitTotpCode(totpCode);
    }
  };

  if (screen === "backupCodes") {
    return (
      <BackupCodesScreen
        codes={backupCodes}
        onContinue={handleBackupCodesContinue}
      />
    );
  }

  if (screen === "passkeyPending") {
    return (
      <div className="auth-mfa-setup auth-two-factor">
        <AuthBrandMark />
        <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
          {STEP_LABELS.passkeyPending}
        </h1>
        <p className="auth-card__subheading">
          Follow the prompt from your browser or device to register your
          passkey.
        </p>
        <div className="auth-card__form-slot">
          <div className="auth-mfa-setup__pending">
            <span className="auth-two-factor__mark">
              <Icon aria-hidden name="passkey" size={24} />
            </span>
            <p className="auth-two-factor__body">
              Waiting for passkey confirmation…
            </p>
          </div>

          <button
            className="auth-two-factor__alternate"
            onClick={() => {
              passkeyAttempt.current += 1;
              onClearError();
              setScreen("chooseMethod");
            }}
            type="button"
          >
            ← Cancel
          </button>
        </div>
      </div>
    );
  }

  if (screen === "totpQr") {
    return (
      <div className="auth-mfa-setup">
        <AuthBrandMark />
        <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
          {STEP_LABELS.scanQr}
        </h1>
        <p className="auth-card__subheading">
          Open Google Authenticator, Authy, or any TOTP app and scan the QR
          code, or enter the key manually.
        </p>

        <div className="auth-card__form-slot">
          <div className="auth-mfa-setup__qr-wrapper" aria-hidden="true">
            <MfaQrCode value={totpUri} size={160} />
          </div>

          <div className="auth-mfa-setup__secret">
            <p className="auth-form__helper">Or enter this key manually:</p>
            <code className="auth-mfa-setup__secret-key">{totpSecret}</code>
          </div>

          <button
            className="auth-form__submit"
            disabled={setupTotpMutation.isPending}
            onClick={() => setScreen("totpVerify")}
            type="button"
          >
            <span className="auth-form__submit-label">
              I&apos;ve scanned the code
            </span>
            <Icon aria-hidden emphasis="bold" name="arrowRight" size={18} />
          </button>

          <button
            className="auth-two-factor__alternate"
            onClick={() => setScreen("chooseMethod")}
            type="button"
          >
            ← Back
          </button>
        </div>
      </div>
    );
  }

  if (screen === "totpVerify") {
    return (
      <div className="auth-mfa-setup">
        <AuthBrandMark />
        <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
          {STEP_LABELS.enterCode}
        </h1>
        <p className="auth-card__subheading">
          Enter the 6-digit code shown in your authenticator app to confirm it
          is working.
        </p>

        <div className="auth-card__form-slot">
          <form className="auth-form" noValidate onSubmit={handleVerifyTotp}>
            <div className="auth-form__field">
              <OtpCodeInput
                describedBy={codeError ? "admin-mfa-code-error" : undefined}
                disabled={enableTotpMutation.isPending}
                invalid={codeError !== null}
                label="Authentication code"
                autoFocus
                onChange={(code) => {
                  setTotpCode(code);
                  setCodeError(null);
                  if (
                    code.length === 6 &&
                    !validateOtpCode(code) &&
                    !enableTotpMutation.isPending
                  ) {
                    void submitTotpCode(code);
                  }
                }}
                value={totpCode}
              />

              {codeError ? (
                <p
                  className="auth-form__error"
                  id="admin-mfa-code-error"
                  role="alert"
                >
                  {codeError}
                </p>
              ) : null}
            </div>

            <button
              aria-busy={enableTotpMutation.isPending}
              className="auth-form__submit"
              disabled={enableTotpMutation.isPending}
              type="submit"
            >
              <span className="auth-form__submit-label">
                {enableTotpMutation.isPending
                  ? "Verifying…"
                  : "Verify & activate"}
              </span>
              <Icon aria-hidden emphasis="bold" name="arrowRight" size={18} />
            </button>

            <button
              className="auth-two-factor__alternate"
              onClick={() => setScreen("totpQr")}
              type="button"
            >
              ← Back
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-mfa-setup auth-two-factor">
      <AuthBrandMark />
      <h1 className="auth-card__heading" id={AUTH_CARD_HEADING_ID}>
        {STEP_LABELS.chooseMethod}
      </h1>
      <p className="auth-card__subheading">
        Set up a passkey or authenticator app before you continue to your
        account.
      </p>

      <div className="auth-card__form-slot">
        {MFA_CONFIG.ALLOW_PASSKEY && passkeySupported && (
          <div className="auth-two-factor__passkey">
            <div className="auth-two-factor__panel">
              <div className="auth-two-factor__panel-body">
                <p className="auth-two-factor__badge">
                  <Icon
                    aria-hidden
                    emphasis="fill"
                    name="recommended"
                    size={11}
                  />
                  Recommended
                </p>

                <div className="auth-two-factor__intro">
                  <span className="auth-two-factor__mark">
                    <Icon aria-hidden name="passkey" size={22} />
                  </span>

                  <div className="auth-two-factor__copy">
                    <p className="auth-two-factor__title">Register a passkey</p>
                    <p className="auth-two-factor__body">
                      Use your device fingerprint, face, or PIN. No code to type
                      — secure and phishing-resistant.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <button
              aria-busy={
                passkeyOptionsMutation.isPending ||
                passkeyVerifyMutation.isPending
              }
              className="auth-form__submit"
              disabled={
                passkeyOptionsMutation.isPending ||
                passkeyVerifyMutation.isPending
              }
              onClick={handleSetupPasskey}
              type="button"
            >
              <span className="auth-form__submit-label">
                {passkeyOptionsMutation.isPending ||
                passkeyVerifyMutation.isPending
                  ? "Setting up passkey…"
                  : "Set up passkey"}
              </span>
              <Icon aria-hidden emphasis="bold" name="arrowRight" size={18} />
            </button>
          </div>
        )}

        {MFA_CONFIG.ALLOW_TOTP && (
          <>
            {MFA_CONFIG.ALLOW_PASSKEY && passkeySupported && (
              <div className="auth-social__divider" aria-hidden="true">
                <span>or</span>
              </div>
            )}

            <button
              aria-label={
                setupTotpMutation.isPending
                  ? "Setting up authenticator app"
                  : undefined
              }
              aria-busy={setupTotpMutation.isPending}
              className="auth-secondary-btn"
              disabled={setupTotpMutation.isPending}
              onClick={handleSetupTotp}
              type="button"
            >
              <Icon aria-hidden name="authenticator" size={18} />
              <span>
                {setupTotpMutation.isPending ? (
                  <LoadingSpinnerIcon size={16} />
                ) : (
                  "Use authenticator app"
                )}
              </span>
            </button>
          </>
        )}

        {onSignOut ? (
          <button
            className="auth-two-factor__alternate"
            onClick={onSignOut}
            type="button"
          >
            Sign out
          </button>
        ) : null}
      </div>
    </div>
  );
}
