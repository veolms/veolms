import "../../styles/shell/controls.css";
import { useState, type FormEvent } from "react";
import type { SetupStorageProvider } from "@veolms/contracts";
import { useFinishSetup } from "../../services/auth";
import { APP_HOME_PATH } from "../../routing/routeAccess";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";
import {
  LoginFieldError,
  LoginFieldLabel,
  LoginSubmitButton,
  loginQuietLinkClasses,
} from "../LoginCardParts";
import { focusFirstError, secretInputProps, SetupField } from "./SetupField";

type OwnProvider = Exclude<SetupStorageProvider, "veolms_media">;

const DEFAULT_REGIONS: Record<OwnProvider, string> = {
  s3: "us-east-1",
  gcs: "auto",
  spaces: "nyc3",
  other: "auto",
};

const PROVIDER_OPTIONS: readonly ThemedSelectOption<OwnProvider>[] = [
  ["s3", "Amazon S3"],
  ["gcs", "Google Cloud Storage"],
  ["spaces", "DigitalOcean Spaces"],
  [
    "other",
    "Other S3-compatible",
    { description: "Cloudflare R2, Backblaze B2, MinIO" },
  ],
];

const CHOICES = [
  { own: false, title: "VeoLMS Media", detail: "Early access" },
  { own: true, title: "Your own storage", detail: "S3, R2 and others" },
];

const BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const PROVIDER_ID = "setup-provider";
const ENDPOINT_ID = "setup-endpoint";
const BUCKET_ID = "setup-bucket";
const REGION_ID = "setup-region";
const ACCESS_KEY_ID = "setup-access-key";
const SECRET_KEY_ID = "setup-secret-key";

export interface SetupStorage {
  own: boolean;
  provider: OwnProvider;
  endpoint: string;
  bucket: string;
  /** Null until typed: the provider's usual region shows meanwhile. */
  region: string | null;
  accessKeyId: string;
  secretAccessKey: string;
}

function isHttpUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function SetupStorageStep({
  storage,
  onChange,
  configured,
}: {
  storage: SetupStorage;
  onChange: (changes: Partial<SetupStorage>) => void;
  configured: boolean;
}) {
  const finish = useFinishSetup();
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const { own, provider } = storage;
  const region = storage.region ?? DEFAULT_REGIONS[provider];
  const busy = finish.isPending || finish.isSuccess;

  const change = (id: string, changes: Partial<SetupStorage>) => {
    setErrors((current) => ({ ...current, [id]: null }));
    onChange(changes);
  };

  const run = (payload: Parameters<typeof finish.mutate>[0]) =>
    finish.mutate(payload, {
      // A full load, so the app starts with the new sign-in.
      onSuccess: () => window.location.replace(APP_HOME_PATH),
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (configured) return run(null);

    const needsEndpoint = own && provider === "other";
    const bucket = storage.bucket.trim();
    const found = {
      [ENDPOINT_ID]:
        !needsEndpoint || isHttpUrl(storage.endpoint.trim())
          ? null
          : "Enter a full https:// address.",
      [BUCKET_ID]: BUCKET_PATTERN.test(bucket)
        ? null
        : "Use lowercase letters, numbers, dots, dashes.",
      [REGION_ID]: !own || region.trim() ? null : "Enter the region.",
      [ACCESS_KEY_ID]: storage.accessKeyId.trim()
        ? null
        : "Enter the access key.",
      [SECRET_KEY_ID]: storage.secretAccessKey.trim()
        ? null
        : "Enter the secret key.",
    };
    setErrors(found);
    if (focusFirstError(found)) return;
    run({
      provider: own ? provider : "veolms_media",
      endpoint: needsEndpoint ? storage.endpoint.trim() : undefined,
      region: own ? region.trim() : "auto",
      bucket,
      accessKeyId: storage.accessKeyId.trim(),
      secretAccessKey: storage.secretAccessKey.trim(),
    });
  };

  const formError = finish.error ? (
    <LoginFieldError id="setup-storage-error">
      {finish.error.message}
    </LoginFieldError>
  ) : null;

  if (configured) {
    return (
      <form className="flex flex-col gap-3.5" onSubmit={submit}>
        <p className="m-0 text-center text-sm text-(--text)">
          Storage is already connected.
        </p>
        {formError}
        <LoginSubmitButton
          busy={busy}
          busyLabel="Finishing…"
          label="Finish setup"
        />
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-3.5" noValidate onSubmit={submit}>
      <fieldset className="m-0 grid grid-cols-2 gap-2 border-0 p-0">
        <legend className="sr-only">Where to store files</legend>
        {CHOICES.map((choice) => (
          <label
            className="relative block cursor-pointer rounded-xl border border-[color-mix(in_srgb,var(--text)_16%,transparent)] p-3 has-checked:border-(--accent) has-checked:bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent)"
            key={choice.title}
          >
            <input
              checked={own === choice.own}
              className="sr-only"
              name="setup-storage-choice"
              onChange={() => {
                setErrors({});
                finish.reset();
                onChange({ own: choice.own });
              }}
              type="radio"
            />
            <span className="block text-sm font-semibold text-(--text)">
              {choice.title}
            </span>
            <span className="mt-0.5 block text-xs text-(--muted)">
              {choice.detail}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="m-0 text-[0.8125rem] leading-5 text-(--muted)">
        {own
          ? "Good for files. Streaming protected course video from your own bucket is not available yet."
          : "VeoLMS Media is in early access. Copy these from your dashboard."}
      </p>

      {own ? (
        <div className="flex flex-col gap-2">
          <LoginFieldLabel
            error={null}
            errorId={`${PROVIDER_ID}-error`}
            htmlFor={PROVIDER_ID}
            label="Provider"
          />
          <ThemedSelect<OwnProvider>
            ariaLabel="Provider"
            className="w-full"
            id={PROVIDER_ID}
            onValueChange={(next) =>
              change(ENDPOINT_ID, {
                provider: next,
                region: storage.region?.trim() ? storage.region : null,
              })
            }
            options={PROVIDER_OPTIONS}
            triggerClassName="h-11.5 rounded-[10px]! px-3.5 text-[0.9375rem]! font-normal!"
            value={provider}
          />
        </div>
      ) : null}

      {own && provider === "other" ? (
        <SetupField
          {...secretInputProps}
          autoComplete="off"
          error={errors[ENDPOINT_ID] ?? null}
          id={ENDPOINT_ID}
          inputMode="url"
          label="Endpoint"
          onChange={(event) =>
            change(ENDPOINT_ID, { endpoint: event.target.value })
          }
          placeholder="https://s3.example.com"
          type="url"
          value={storage.endpoint}
        />
      ) : null}

      <SetupField
        {...secretInputProps}
        autoComplete="off"
        error={errors[BUCKET_ID] ?? null}
        id={BUCKET_ID}
        label={own ? "Bucket name" : "Library ID"}
        onChange={(event) => change(BUCKET_ID, { bucket: event.target.value })}
        value={storage.bucket}
      />
      {own ? (
        <SetupField
          {...secretInputProps}
          autoComplete="off"
          error={errors[REGION_ID] ?? null}
          id={REGION_ID}
          label="Region"
          onChange={(event) =>
            change(REGION_ID, { region: event.target.value })
          }
          value={region}
        />
      ) : null}
      <SetupField
        {...secretInputProps}
        autoComplete="off"
        error={errors[ACCESS_KEY_ID] ?? null}
        id={ACCESS_KEY_ID}
        label="Access key ID"
        onChange={(event) =>
          change(ACCESS_KEY_ID, { accessKeyId: event.target.value })
        }
        value={storage.accessKeyId}
      />
      <SetupField
        {...secretInputProps}
        autoComplete="new-password"
        error={errors[SECRET_KEY_ID] ?? null}
        id={SECRET_KEY_ID}
        label="Secret access key"
        onChange={(event) =>
          change(SECRET_KEY_ID, { secretAccessKey: event.target.value })
        }
        type="password"
        value={storage.secretAccessKey}
      />

      {formError}
      <LoginSubmitButton
        busy={busy}
        busyLabel="Testing and saving…"
        label="Test and finish setup"
      />
      <button
        className={loginQuietLinkClasses}
        disabled={busy}
        onClick={() => run(null)}
        type="button"
      >
        Skip for now
      </button>
      <p className="m-0 text-center text-xs text-(--muted)">
        You can connect storage later on the server with{" "}
        <code>./veolms settings storage</code>.
      </p>
    </form>
  );
}
