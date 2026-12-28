import {
  CERTIFICATE_SIGNER_MAX_LENGTH,
  type CertificateAcademySettings,
} from "@veolms/contracts/certificate";
import { useState, type FormEvent } from "react";

import { Button } from "../../components/Button";
import { useUnsavedOnPage } from "../../editing/PageUnsaved";
import { TextField } from "../../home-page-settings/homePageSettingsControls";
import { useUpdateCertificateAcademySettings } from "../../services/certificates";

/** Who signs the built-in certificate: the lines under the signature. */
export function CertificateSignerForm({
  saved,
  className,
  setNotice,
}: {
  saved: CertificateAcademySettings;
  className: string;
  setNotice?: (message: string) => void;
}) {
  const update = useUpdateCertificateAcademySettings();
  // Null until typed in: the field shows what is saved.
  const [name, setName] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const savedName = saved.signerName ?? "";
  const savedTitle = saved.signerTitle ?? "";
  const signerName = (name ?? savedName).trim();
  const signerTitle = (title ?? savedTitle).trim();
  const printsBuiltIn = saved.legacySignature === true && !saved.signature;
  const isDirty = signerName !== savedName || signerTitle !== savedTitle;
  useUnsavedOnPage(isDirty || update.isPending);

  const discard = () => {
    update.reset();
    setName(null);
    setTitle(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isDirty || update.isPending) return;
    update.mutate(
      { signerName, signerTitle },
      {
        onSuccess: () => {
          // What was typed while it saved stays, unsaved.
          setName((current) => (current === name ? null : current));
          setTitle((current) => (current === title ? null : current));
          setNotice?.("Signer saved.");
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className={className} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="certificate-signer-name"
          label="Signer's name"
          value={name ?? savedName}
          onChange={setName}
          maxLength={CERTIFICATE_SIGNER_MAX_LENGTH}
          hint={`Printed under the signature. Leave empty for ${
            printsBuiltIn
              ? "the built-in signature's own name and title"
              : "the academy's name"
          }.`}
        />
        <TextField
          id="certificate-signer-title"
          label="Signer's title"
          value={title ?? savedTitle}
          onChange={setTitle}
          maxLength={CERTIFICATE_SIGNER_MAX_LENGTH}
          hint="Printed under the name. Leave empty for no second line."
        />
      </div>
      <p className="m-0 text-[0.8rem] text-(--muted)">
        For the built-in design. A design you uploaded stays as it is.
      </p>
      {update.error ? (
        <p className="m-0 text-[0.8rem] text-rose-500" role="alert">
          {update.error.message}
        </p>
      ) : null}
      {isDirty || update.isPending ? (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-45"
            disabled={update.isPending}
            onClick={discard}
          >
            Discard
          </button>
          <Button type="submit" motion="static" disabled={update.isPending}>
            Save signer
          </Button>
        </div>
      ) : null}
    </form>
  );
}
