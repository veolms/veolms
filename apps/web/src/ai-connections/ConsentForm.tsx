import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { KeyIcon as Key } from "@phosphor-icons/react/Key";
import type {
  AiConsentPreviewRequest,
  AiConsentPreviewResponse,
  CurrentUserResponse,
  FreshProof,
} from "@veolms/contracts";
import { useState, type FormEvent } from "react";

import { loginButtonClasses } from "../auth/LoginCardParts";
import { OtpCodeInput } from "../auth/OtpCodeInput";
import { startPasskeyAuthentication } from "../auth/webauthn";
import { Icon } from "../icons/Icon";
import { cn } from "../lib/utils";
import { productName } from "../routing/routeDescriptors";
import { useAnswerAiConsent } from "../services/ai-connections";
import { usePasskeyLoginOptions } from "../services/auth";
import {
  ConsentCard,
  PermissionRow,
  ReturnAddress,
  softTextClasses,
} from "./consentParts";

/** How the person proves it is them. A backup code stands in for either. */
type Way = "passkey" | "code" | "backup";
const CODE_LENGTH = { code: 6, backup: 8 } as const;
const SWITCH_TO: Record<Way, string> = {
  passkey: "Use passkey instead",
  code: "Use authenticator app instead",
  backup: "Use a backup code instead",
};
const WRONG_CODE = {
  code: "That code is not right. Wait for the next one in your app and type it here.",
  backup: "That backup code is not right, or it was used before.",
} as const;

const CODE_FIELD_ID = "ai-consent-code";
const ERROR_ID = "ai-consent-error";

/** The approved card: who asks, what it may do, the proof, Allow and Cancel. */
export function ConsentForm({
  app,
  ask,
  user,
}: {
  app: AiConsentPreviewResponse;
  ask: AiConsentPreviewRequest;
  user: NonNullable<CurrentUserResponse>;
}) {
  const answer = useAnswerAiConsent();
  const passkeyOptions = usePasskeyLoginOptions();
  const ways: Way[] = [
    ...(user.passkeyEnabled ? (["passkey"] as const) : []),
    // shortcut: a site with SKIP_ADMIN_MFA names neither (never production),
    // so the code is offered; put both in the preview if passkeys matter there.
    ...(user.totpEnabled || !user.passkeyEnabled ? (["code"] as const) : []),
    "backup",
  ];
  const [way, setWay] = useState(ways[0]!);
  const [switched, setSwitched] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<{ text: string; code?: boolean } | null>(
    null,
  );
  const [write, setWrite] = useState(true);
  const [confirm, setConfirm] = useState(true);
  const [busy, setBusy] = useState<"allow" | "cancel" | null>(null);
  const [answered, setAnswered] = useState<"allow" | "cancel" | null>(null);

  const mayWrite = app.scopes.includes("procodrr.write");
  const mayConfirm = app.scopes.includes("procodrr.confirm");
  const nextWay = ways[(ways.indexOf(way) + 1) % ways.length]!;
  const wrongCode = error?.code === true;
  const ready =
    way === "passkey" || (code.length === CODE_LENGTH[way] && !wrongCode);

  const changeCode = (next: string) => {
    setError(null);
    setCode(next);
  };

  const readProof = async (): Promise<FreshProof> => {
    if (way !== "passkey") return { kind: "code", code };
    const { response } = await startPasskeyAuthentication(
      await passkeyOptions.mutateAsync(),
    );
    return { kind: "passkey", response };
  };

  const send = async (choice: "allow" | "cancel") => {
    if (busy) return;
    setError(null);
    setBusy(choice);
    const allow = choice === "allow";
    try {
      const { redirectTo } = await answer.mutateAsync({
        ...ask,
        allow,
        write: allow && mayWrite && write,
        confirm: allow && mayConfirm && confirm,
        ...(allow ? { proof: await readProof() } : {}),
      });
      setAnswered(choice);
      window.location.assign(redirectTo);
    } catch (reason: unknown) {
      const { code: kind, message } = reason as {
        code?: string;
        message?: string;
      };
      setError(
        kind === "INVALID_CODE" && way !== "passkey"
          ? { text: WRONG_CODE[way], code: true }
          : { text: message || "Something went wrong. Please try again." },
      );
      setBusy(null);
    }
  };

  if (answered) {
    return (
      <ConsentCard
        title={
          answered === "allow"
            ? `${app.appName} is connected`
            : "Nothing was allowed"
        }
        note={
          <span role="status">
            Sending you back to{" "}
            {app.onThisComputer ? "the app on this computer" : app.returnHost}.
          </span>
        }
      />
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) void send("allow");
  };

  const errorLine = error ? (
    <p
      className="m-0 text-sm leading-5 text-(--danger)"
      id={ERROR_ID}
      role="alert"
    >
      {error.text}
    </p>
  ) : null;
  const describedBy = error ? ERROR_ID : undefined;

  return (
    <ConsentCard
      title={`Allow ${app.checked ? app.appName : "this app"} to use ${productName}?`}
      note={`You are signed in as ${user.displayName}.`}
    >
      <ReturnAddress app={app} />

      <form className="contents" noValidate onSubmit={submit}>
        <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy !== null}>
          <legend className="mb-1.5 p-0 font-bold">What it may do</legend>
          <div className="-mx-2.5 grid gap-0.5">
            <PermissionRow
              checked
              help="Always on. Learners appear only as codes."
              title="Read your courses and numbers"
            />
            {mayWrite ? (
              <PermissionRow
                checked={write}
                help="Lesson notes, quizzes, course details."
                onChange={setWrite}
                title="Write drafts and everyday changes"
              />
            ) : null}
            {mayConfirm ? (
              <PermissionRow
                checked={confirm}
                help={`Publish, delete, money, access. Nothing happens until you press Confirm in ${productName}.`}
                onChange={setConfirm}
                title="Prepare big steps for you"
              />
            ) : null}
          </div>
        </fieldset>

        <p className={cn("m-0 text-sm leading-5", softTextClasses)}>
          It can do no more than you can. It ends after 90 days, or when you
          remove it in your profile.
        </p>

        {way === "passkey" ? (
          errorLine
        ) : (
          <div className="grid gap-2.5">
            <label className="font-bold" htmlFor={CODE_FIELD_ID}>
              {way === "code"
                ? "Code from your authenticator app"
                : "Backup recovery code"}
            </label>
            {way === "code" ? (
              <div className="w-fit">
                <OtpCodeInput
                  autoFocus={switched}
                  describedBy={describedBy}
                  disabled={busy !== null}
                  id={CODE_FIELD_ID}
                  invalid={wrongCode}
                  label="Code from your authenticator app"
                  onChange={changeCode}
                  value={code}
                />
              </div>
            ) : (
              <div className="auth-form__input-shell">
                <Icon aria-hidden name="lock" size={18} />
                <input
                  aria-describedby={describedBy}
                  aria-invalid={wrongCode}
                  autoComplete="off"
                  autoFocus={switched}
                  className="auth-form__input"
                  disabled={busy !== null}
                  id={CODE_FIELD_ID}
                  inputMode="numeric"
                  maxLength={8}
                  onChange={(event) =>
                    changeCode(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="8-digit backup code"
                  type="text"
                  value={code}
                />
              </div>
            )}
            {errorLine}
          </div>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2.5">
          <button
            className={cn(
              loginButtonClasses.base,
              loginButtonClasses.secondary,
              "px-2",
            )}
            disabled={busy !== null}
            onClick={() => void send("cancel")}
            type="button"
          >
            Cancel
          </button>
          <button
            aria-busy={busy === "allow"}
            className={cn(
              loginButtonClasses.base,
              loginButtonClasses.primary,
              busy === null && "disabled:cursor-default disabled:opacity-45",
            )}
            disabled={busy !== null || !ready}
            type="submit"
          >
            {busy === "allow" ? (
              <CircleNotch
                aria-hidden
                className="animate-spin motion-reduce:animate-none"
                size={18}
                weight="bold"
              />
            ) : way === "passkey" ? (
              <Key aria-hidden size={18} />
            ) : null}
            {way === "passkey" ? "Allow with passkey" : "Allow"}
          </button>
        </div>

        <button
          // Important over auth.css, which is outside any layer.
          className="auth-two-factor__alternate -mt-2 -mb-1.5 min-h-8 text-sm! text-[color-mix(in_srgb,var(--muted)_74%,var(--text))]! underline underline-offset-3 hover:text-(--text)!"
          disabled={busy !== null}
          onClick={() => {
            changeCode("");
            setSwitched(true);
            setWay(nextWay);
          }}
          type="button"
        >
          {SWITCH_TO[nextWay]}
        </button>
      </form>
    </ConsentCard>
  );
}
