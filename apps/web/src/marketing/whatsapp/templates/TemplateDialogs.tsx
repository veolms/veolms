import {
  WHATSAPP_TEMPLATE_LIMITS,
  type WhatsAppTemplateSummary,
} from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { TranslateIcon as Translate } from "@phosphor-icons/react/Translate";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import { getApiError } from "../../../lib/api-error";
import { useDeviceDraft } from "../../../lib/autosync";
import {
  useDeleteWhatsAppTemplate,
  useDuplicateWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { LANGUAGE_OPTIONS, languageName } from "../whatsappHelpers";
import { FieldLabel } from "../../marketingUi";
import { toTemplateName } from "../editor/templateDraft";
import { SendFromTemplate } from "./SendTemplateDialog";

export type TemplateDialog =
  | { kind: "delete"; template: WhatsAppTemplateSummary }
  | { kind: "send"; template: WhatsAppTemplateSummary }
  | { kind: "duplicate"; template: WhatsAppTemplateSummary }
  | { kind: "language"; template: WhatsAppTemplateSummary };

interface DialogProps {
  template: WhatsAppTemplateSummary;
  onClose: () => void;
  onCreated: (id: string) => void;
  onDeleted: (message: string) => void;
}

function DialogError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="m-0 text-[13px] text-rose-500">
      {message}
    </p>
  ) : null;
}

function DeleteDialog({ template, onClose, onDeleted }: DialogProps) {
  const remove = useDeleteWhatsAppTemplate();
  const [allLanguages, setAllLanguages] = useState(false);
  const choices = [
    [false, `This language only (${languageName(template.language)})`],
    [true, "All languages"],
  ] as const;
  return (
    <ConfirmActionModal
      id="whatsapp-template-delete"
      isOpen
      isPending={remove.isPending}
      onClose={onClose}
      onConfirm={() =>
        remove.mutate(
          { id: template.id, allLanguages },
          {
            onSuccess: () => {
              onClose();
              onDeleted(`Deleted “${template.name || "Untitled template"}”.`);
            },
          },
        )
      }
      icon={Trash}
      tone="danger"
      title="Delete this template?"
      description={
        template.status === "draft"
          ? `“${template.name || "Untitled template"}” is removed.`
          : `“${template.name}” is also deleted in Meta, and its name can’t be used for 30 days. A record stays here under “Deleted”.`
      }
      cancelLabel="Cancel"
      confirmLabel="Delete"
      pendingLabel="Deleting…"
    >
      {template.name ? (
        <fieldset className="m-0 grid gap-1 border-0 p-0">
          <legend className="sr-only">What to delete</legend>
          {choices.map(([value, label]) => (
            <label
              key={label}
              className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-(--text)"
            >
              <input
                type="radio"
                name="delete-languages"
                checked={allLanguages === value}
                onChange={() => setAllLanguages(value)}
                className="size-4 accent-(--accent)"
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <DialogError
        message={remove.error ? getApiError(remove.error).message : null}
      />
    </ConfirmActionModal>
  );
}

function CopyDialog({
  template,
  onClose,
  onCreated,
  language: addingLanguage,
}: DialogProps & { language: boolean }) {
  const duplicate = useDuplicateWhatsAppTemplate();
  const kept = useDeviceDraft({
    key: {
      entity: "whatsapp-template",
      entityId: template.id,
      scope: addingLanguage ? "language" : "copy",
    },
    initialValue: {
      name: `${template.name}_copy`.slice(0, WHATSAPP_TEMPLATE_LIMITS.name),
      language: "",
    },
  });
  const { name, language } = kept.value;
  const setName = (next: string) =>
    kept.setValue((current) => ({ ...current, name: next }));
  const setLanguage = (next: string) =>
    kept.setValue((current) => ({ ...current, language: next }));
  return (
    <ConfirmActionModal
      id="whatsapp-template-copy"
      isOpen
      isPending={duplicate.isPending}
      confirmDisabled={addingLanguage ? !language : !name}
      onClose={() => {
        kept.forget();
        onClose();
      }}
      onConfirm={() =>
        duplicate.mutate(
          {
            id: template.id,
            body: addingLanguage ? { language } : { name },
          },
          {
            onSuccess: (created) => {
              kept.forget();
              onClose();
              onCreated(created.id);
            },
          },
        )
      }
      icon={addingLanguage ? Translate : Copy}
      title={addingLanguage ? "Add a language" : "Duplicate template"}
      description={
        addingLanguage
          ? `A new draft of “${template.name}” for you to write in another language.`
          : "A new draft with the same content. Give it its own name."
      }
      cancelLabel="Cancel"
      confirmLabel={addingLanguage ? "Add language" : "Duplicate"}
      pendingLabel="Creating…"
    >
      {addingLanguage ? (
        <div>
          <FieldLabel htmlFor="whatsapp-copy-language">Language</FieldLabel>
          <div className={`${fieldClass} flex w-full items-center`}>
            <ThemedSelect
              id="whatsapp-copy-language"
              value={language}
              onValueChange={setLanguage}
              options={[
                ["", "Choose a language"],
                ...LANGUAGE_OPTIONS.filter(
                  ([code]) => code !== template.language,
                ),
              ]}
              searchable
              searchPlaceholder="Search languages"
              ariaLabel="Language"
              triggerClassName={selectTriggerClass}
            />
          </div>
        </div>
      ) : (
        <div>
          <FieldLabel
            htmlFor="whatsapp-copy-name"
            hint={`${name.length}/${WHATSAPP_TEMPLATE_LIMITS.name}`}
          >
            Template name
          </FieldLabel>
          <input
            id="whatsapp-copy-name"
            value={name}
            maxLength={WHATSAPP_TEMPLATE_LIMITS.name}
            onChange={(event) => setName(toTemplateName(event.target.value))}
            className={`${fieldClass} w-full`}
          />
        </div>
      )}
      <DialogError
        message={duplicate.error ? getApiError(duplicate.error).message : null}
      />
    </ConfirmActionModal>
  );
}

export function TemplateDialogs({
  dialog,
  onSent,
  ...props
}: Omit<DialogProps, "template"> & {
  dialog: TemplateDialog | null;
  onSent?: (message: string) => void;
}) {
  if (!dialog) return null;
  const key = `${dialog.kind}:${dialog.template.id}`;
  return dialog.kind === "send" ? (
    <SendFromTemplate
      key={key}
      template={dialog.template}
      onSent={(message) => onSent?.(message)}
      onClose={props.onClose}
    />
  ) : dialog.kind === "delete" ? (
    <DeleteDialog key={key} template={dialog.template} {...props} />
  ) : (
    <CopyDialog
      key={key}
      template={dialog.template}
      language={dialog.kind === "language"}
      {...props}
    />
  );
}
