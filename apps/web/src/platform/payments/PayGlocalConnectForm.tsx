import { useId, useRef, useState, type FormEvent } from "react";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { FileArrowUpIcon as FileArrowUp } from "@phosphor-icons/react/FileArrowUp";
import { LockKeyIcon as LockKey } from "@phosphor-icons/react/LockKey";
import type { PaymentGatewayMode } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useConnectPayGlocal } from "../../services/payment-gateways";
import { ChoiceCard, RadioGroup } from "../../settings/SettingsControls";
import { FIELD_CLASS, PaymentNote } from "./paymentGatewayParts";

/** Far above any key file; a wrong file is not read into the page. */
const MAX_KEY_FILE_BYTES = 10_000;

interface KeyDraft {
  key: string;
  keyId: string;
  /** The merchant the key's file names. */
  merchantId: string | null;
  fileName: string | null;
}

const EMPTY_KEY: KeyDraft = {
  key: "",
  keyId: "",
  merchantId: null,
  fileName: null,
};

/** PayGlocal names a key file "<key ID>_<merchant>.pem". */
function keyIdFromFileName(name: string): string | null {
  const id = name.split("_")[0] ?? "";
  return name.includes("_") && /^[A-Za-z0-9-]{4,100}$/u.test(id) ? id : null;
}

/**
 * In a portfolio account the key's merchant is another one than payments are
 * made for, and PayGlocal has to be told both.
 */
function merchantFromFileName(name: string): string | null {
  const merchant = name
    .slice(name.indexOf("_") + 1)
    .replace(/(?: ?\(\d+\))?\.\w+$/u, "");
  return /^[A-Za-z0-9_-]{3,60}$/u.test(merchant) ? merchant : null;
}

/** One key: its file (or its text) and its key ID. */
function KeyFields({
  title,
  help,
  draft,
  onChange,
  secret = false,
}: {
  title: string;
  help: string;
  draft: KeyDraft;
  onChange: (draft: KeyDraft) => void;
  secret?: boolean;
}) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_KEY_FILE_BYTES) {
      setProblem("This file is too large to be a key file.");
      return;
    }
    const key = (await file.text()).trim();
    if (!key.includes("-----BEGIN")) {
      setProblem("This is not a key file (.pem).");
      return;
    }
    setProblem(null);
    onChange({
      key,
      keyId: keyIdFromFileName(file.name) ?? draft.keyId,
      merchantId: keyIdFromFileName(file.name)
        ? merchantFromFileName(file.name)
        : null,
      fileName: file.name,
    });
  };

  return (
    <fieldset className="m-0 grid min-w-0 gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-3.5">
      <legend className="px-1 text-[0.85rem] font-semibold text-(--text)">
        {title}
      </legend>
      <p className="m-0 text-[0.78rem] leading-5 text-(--muted)">{help}</p>
      {draft.key ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[0.82rem] text-(--text)">
          <CheckCircle
            size={18}
            weight="fill"
            aria-hidden
            className="shrink-0 text-(--success)"
          />
          <span className="min-w-0 flex-1 truncate">
            {draft.fileName ?? "Key pasted"}
          </span>
          <Button
            variant="quiet"
            elevation="flat"
            onClick={() =>
              onChange({ ...draft, key: "", merchantId: null, fileName: null })
            }
          >
            Change
          </Button>
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".pem,.cert,.crt,.cer,.txt"
            className="sr-only"
            tabIndex={-1}
            aria-label={`${title} file`}
            onChange={(event) => {
              void readFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button
            variant="quiet"
            elevation="flat"
            className="justify-self-start"
            onClick={() => fileRef.current?.click()}
          >
            <FileArrowUp size={16} />
            Choose file
          </Button>
          <textarea
            aria-label={`${title}, pasted`}
            placeholder="…or paste the file's text here"
            rows={2}
            spellCheck={false}
            autoComplete="off"
            value=""
            onChange={(event) => {
              const key = event.target.value.trim();
              if (!key) return;
              setProblem(null);
              onChange({ ...draft, key, merchantId: null, fileName: null });
            }}
            className={`${FIELD_CLASS} h-auto! py-2 font-mono ${secret ? "[-webkit-text-security:disc]" : ""}`}
          />
        </div>
      )}
      {problem ? (
        <p role="alert" className="m-0 text-[0.78rem] text-rose-500">
          {problem}
        </p>
      ) : null}
      <label
        htmlFor={id}
        className="grid gap-1.5 text-[0.82rem] font-medium text-(--text)"
      >
        Key ID
        <input
          id={id}
          value={draft.keyId}
          onChange={(event) =>
            onChange({ ...draft, keyId: event.target.value.trim() })
          }
          placeholder="Filled in from the file's name"
          spellCheck={false}
          autoComplete="off"
          className={`${FIELD_CLASS} font-mono`}
        />
      </label>
    </fieldset>
  );
}

/** PayGlocal's five details, checked with PayGlocal when they are saved. */
export function PayGlocalConnectForm({
  replacing,
  onConnected,
  onCancel,
}: {
  replacing: boolean;
  onConnected: () => void;
  onCancel?: () => void;
}) {
  const connect = useConnectPayGlocal();
  const merchantFieldId = useId();
  const [mode, setMode] = useState<PaymentGatewayMode>("test");
  const [merchantId, setMerchantId] = useState("");
  const [publicKey, setPublicKey] = useState<KeyDraft>(EMPTY_KEY);
  const [privateKey, setPrivateKey] = useState<KeyDraft>(EMPTY_KEY);
  const keyMerchantId =
    privateKey.merchantId && privateKey.merchantId !== merchantId.trim()
      ? privateKey.merchantId
      : undefined;
  const ready =
    merchantId.trim() !== "" &&
    [publicKey, privateKey].every((one) => one.key && one.keyId);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || connect.isPending) return;
    connect.mutate(
      {
        mode,
        merchantId: merchantId.trim(),
        publicKey: publicKey.key,
        publicKeyId: publicKey.keyId,
        privateKey: privateKey.key,
        privateKeyId: privateKey.keyId,
        privateKeyMerchantId: keyMerchantId,
      },
      {
        onSuccess: () => {
          // Nothing of the keys stays on the page.
          setPublicKey(EMPTY_KEY);
          setPrivateKey(EMPTY_KEY);
          onConnected();
        },
      },
    );
  };

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={submit}
      autoComplete="off"
      noValidate
    >
      <RadioGroup
        label="Which keys these are"
        className="grid gap-2.5 sm:grid-cols-2"
      >
        <ChoiceCard
          className="min-h-0!"
          checked={mode === "test"}
          onChange={() => setMode("test")}
          label="Test keys"
          note="From PayGlocal's test dashboard (UAT). No real money."
        />
        <ChoiceCard
          className="min-h-0!"
          checked={mode === "live"}
          onChange={() => setMode("live")}
          label="Live keys"
          note="From PayGlocal's live dashboard. Real payments."
        />
      </RadioGroup>
      <label
        htmlFor={merchantFieldId}
        className="grid gap-1.5 text-[0.82rem] font-medium text-(--text)"
      >
        Merchant ID
        <input
          id={merchantFieldId}
          value={merchantId}
          onChange={(event) => setMerchantId(event.target.value)}
          placeholder="Your MID in PayGlocal"
          spellCheck={false}
          autoComplete="off"
          className={`${FIELD_CLASS} font-mono`}
        />
      </label>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <KeyFields
          title="PayGlocal public key"
          help="Called “PayGlocal Common Certificate” in PayGlocal."
          draft={publicKey}
          onChange={setPublicKey}
        />
        <KeyFields
          title="Your private key"
          help="The RSA key you generate. PayGlocal lets you download it only once."
          draft={privateKey}
          onChange={setPrivateKey}
          secret
        />
      </div>
      {keyMerchantId && merchantId.trim() ? (
        <PaymentNote>
          Your private key belongs to {keyMerchantId}, not to this Merchant ID.
          That is right for an account with several Merchant IDs; otherwise
          check both.
        </PaymentNote>
      ) : null}
      <p className="m-0 flex items-start gap-1.5 text-[0.78rem] leading-5 text-(--muted)">
        <LockKey size={15} aria-hidden className="mt-0.5 shrink-0" />
        Stored encrypted. Nobody can see the keys again after saving.
      </p>
      {connect.isError ? (
        <PaymentNote tone="warning">
          {getApiError(connect.error).message}
        </PaymentNote>
      ) : null}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" disabled={!ready || connect.isPending}>
          {connect.isPending ? <LoadingSpinnerIcon size={16} /> : null}
          {connect.isPending
            ? "Checking with PayGlocal…"
            : replacing
              ? "Check and replace"
              : "Check and connect"}
        </Button>
        {onCancel ? (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
