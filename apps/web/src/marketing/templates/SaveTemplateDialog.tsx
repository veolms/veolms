import { FloppyDiskIcon as Save } from "@phosphor-icons/react/FloppyDisk";
import { useState } from "react";

import { useDeviceDraft } from "../../lib/autosync";

import { getApiError } from "../../lib/api-error";
import { useCreateEmailTemplate } from "../../services/marketing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { fieldClass } from "../../workshops/workshopHelpers";
import { FieldLabel } from "../marketingUi";

export const TEMPLATE_NAME_MAX = 80;

/** Keeps an email's words and look as a template. */
export function SaveTemplateDialog({
  emailId,
  suggestedName,
  beforeSave,
  onClose,
  onSaved,
}: {
  emailId: string;
  suggestedName: string;
  /** Saves what is on screen: the template is made from the saved email. */
  beforeSave: () => Promise<unknown>;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const create = useCreateEmailTemplate();
  const kept = useDeviceDraft({
    key: { entity: "save-template", entityId: emailId, scope: "name" },
    initialValue: suggestedName.slice(0, TEMPLATE_NAME_MAX),
  });
  const { value: name, setValue: setName } = kept;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    setSaving(true);
    try {
      await beforeSave();
      const template = await create.mutateAsync({
        name: name.trim(),
        from: { type: "email", id: emailId },
      });
      kept.forget();
      onSaved(template.name);
    } catch (failure) {
      setError(getApiError(failure).message);
    }
    setSaving(false);
  }

  return (
    <ConfirmActionModal
      id="save-email-template"
      isOpen
      isPending={saving}
      confirmDisabled={!name.trim()}
      onClose={() => {
        kept.forget();
        onClose();
      }}
      onConfirm={() => void save()}
      icon={Save}
      title="Save as template"
      description="Use it again in any campaign or automation."
      cancelLabel="Cancel"
      confirmLabel="Save template"
      pendingLabel="Saving…"
    >
      <div>
        <FieldLabel htmlFor="email-template-name">Name</FieldLabel>
        <input
          id="email-template-name"
          value={name}
          maxLength={TEMPLATE_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          className={`${fieldClass} w-full`}
        />
      </div>
      {error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {error}
        </p>
      ) : null}
    </ConfirmActionModal>
  );
}
