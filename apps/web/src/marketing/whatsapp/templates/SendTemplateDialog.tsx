import {
  whatsAppVariables,
  type WhatsAppTemplateDraft,
  type WhatsAppTemplateSummary,
} from "@veolms/contracts";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { useRef, useState } from "react";

import {
  CountryCodeSelect,
  getDefaultCountry,
} from "../../../auth/CountryCodeSelect";
import { CountryFlag } from "../../../auth/CountryFlag";
import {
  findCountry,
  findCountryByPhoneNumber,
  formatNationalPhoneNumber,
  toInternationalPhoneNumber,
  toNationalNumber,
  validateMobile,
} from "../../../auth/identifier";
import { Button } from "../../../components/Button";
import { getApiError } from "../../../lib/api-error";
import { useCurrentUser } from "../../../services/auth";
import {
  useSendWhatsAppTemplate,
  useWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldsSkeleton } from "../../MarketingSkeletons";
import { FieldLabel } from "../../marketingUi";
import { previewDraftOf } from "../editor/templateDraft";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import { sampleOf, variableTitle } from "../messages/messageFields";
import { shownNumber } from "./shownNumber";
import { defaultTestNumber, rememberTestNumber } from "./testNumber";

interface TypedForm {
  /** Null until the default number is changed. */
  number: { countryId: string; digits: string } | null;
  /** Only the boxes that were typed in. */
  values: Record<string, string>;
}

/**
 * A number, the words for each variable, and Send. With `to` the number is
 * settled: the message is previewed and every box starts empty unless given.
 */
export function SendTemplateDialog({
  title,
  draft,
  initialValues,
  loadError,
  onSend,
  onSent,
  onClose,
  to,
}: {
  to?: string;
  title: string;
  /** Undefined while it loads. */
  draft: WhatsAppTemplateDraft | undefined;
  /** What the boxes start with, by key; else the template's sample. */
  initialValues?: Record<string, string>;
  loadError?: string | undefined;
  onSend: (body: {
    phoneNo: string;
    values: Record<string, string>;
  }) => Promise<unknown>;
  onSent: (message: string) => void;
  onClose: () => void;
}) {
  const user = useCurrentUser().data;
  const [form, setForm] = useState<TypedForm>({ number: null, values: {} });
  const [left, setLeft] = useState(false);
  const [isPending, setPending] = useState(false);
  const [error, setError] = useState("");
  // State alone is a render late for a double click.
  const sending = useRef(false);

  const fallback = defaultTestNumber(user);
  const editing = !to && (form.number !== null || fallback === null);
  const country =
    findCountry(form.number?.countryId ?? "") ?? getDefaultCountry();
  const digits = form.number?.digits ?? "";
  const invalid = editing ? validateMobile(digits, country) : null;
  const phoneNo =
    to ??
    (!editing
      ? fallback
      : invalid
        ? null
        : toInternationalPhoneNumber(digits, country));

  const variables = draft ? whatsAppVariables(draft) : [];
  const values = Object.fromEntries(
    variables.map((variable) => [
      variable.key,
      form.values[variable.key] ??
        initialValues?.[variable.key] ??
        // A real person gets no example words by accident.
        (to ? "" : sampleOf(draft!, variable)),
    ]),
  );
  const incomplete =
    !draft || !phoneNo || Object.values(values).some((words) => !words.trim());

  const setNumber = (number: TypedForm["number"]) =>
    setForm((current) => ({ ...current, number }));

  function edit() {
    const own = findCountryByPhoneNumber(fallback!) ?? getDefaultCountry();
    setNumber({
      countryId: own.id,
      digits: toNationalNumber(fallback!, own),
    });
  }

  async function send() {
    if (sending.current || incomplete) return;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await onSend({ phoneNo, values });
      if (user && !to) rememberTestNumber(user.id, phoneNo);
      onClose();
      onSent(`Sent to ${shownNumber(phoneNo)}`);
    } catch (failure) {
      setError(getApiError(failure).message);
      setPending(false);
      sending.current = false;
    }
  }

  return (
    <ConfirmActionModal
      id="whatsapp-template-send"
      isOpen
      isPending={isPending}
      confirmDisabled={incomplete}
      onClose={onClose}
      onConfirm={() => void send()}
      icon={Send}
      title={title}
      description={to ? "They get it on WhatsApp." : "See it on a phone."}
      cancelLabel="Cancel"
      confirmLabel="Send"
      pendingLabel="Sending…"
    >
      {to && draft ? (
        <WhatsAppPreview
          draft={draft}
          values={Object.fromEntries(
            Object.entries(values).filter(([, words]) => words.trim()),
          )}
          className="rounded-xl"
        />
      ) : null}
      {to ? null : editing || fallback === null ? (
        <div className="min-w-0">
          <FieldLabel htmlFor="whatsapp-send-number">Mobile number</FieldLabel>
          <div className="flex min-w-0 gap-2">
            <div className={`${fieldClass} flex shrink-0 items-center`}>
              <CountryCodeSelect
                value={country.id}
                onCountryChange={(next) =>
                  setNumber({ countryId: next.id, digits })
                }
                triggerClassName={selectTriggerClass}
              />
            </div>
            <input
              id="whatsapp-send-number"
              type="tel"
              inputMode="numeric"
              autoFocus={form.number !== null}
              autoComplete="tel-national"
              value={formatNationalPhoneNumber(digits, country)}
              onChange={(event) =>
                setNumber({
                  countryId: country.id,
                  digits: toNationalNumber(event.target.value, country),
                })
              }
              onBlur={() => setLeft(true)}
              className={`${fieldClass} w-full min-w-0`}
            />
          </div>
          {left && digits && invalid ? (
            <p className="mt-1 mb-0 text-[12px] text-amber-500">{invalid}</p>
          ) : null}
        </div>
      ) : (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-(--text)">
            <CountryFlag
              code={findCountryByPhoneNumber(fallback)?.id ?? ""}
              className="h-3.5 w-5 shrink-0"
            />
            <span className="truncate">{shownNumber(fallback)}</span>
          </span>
          <Button variant="quiet" onClick={edit} disabled={isPending}>
            Edit
          </Button>
        </div>
      )}
      {draft ? (
        variables.map((variable) => (
          <div key={variable.key} className="min-w-0">
            <FieldLabel htmlFor={`whatsapp-send-${variable.key}`}>
              {variableTitle(variable)}
            </FieldLabel>
            <input
              id={`whatsapp-send-${variable.key}`}
              value={values[variable.key]}
              placeholder={to ? sampleOf(draft, variable) : undefined}
              maxLength={1024}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  values: {
                    ...current.values,
                    [variable.key]: event.target.value,
                  },
                }))
              }
              className={`${fieldClass} w-full`}
            />
          </div>
        ))
      ) : loadError ? null : (
        <FieldsSkeleton label="Loading the template" fields={2} />
      )}
      {error || loadError ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {error || loadError}
        </p>
      ) : null}
    </ConfirmActionModal>
  );
}

/** "Send template" from a template's menu: no campaign behind it. */
export function SendFromTemplate({
  template,
  onSent,
  onClose,
}: {
  template: WhatsAppTemplateSummary;
  onSent: (message: string) => void;
  onClose: () => void;
}) {
  const detail = useWhatsAppTemplate(template.id);
  const send = useSendWhatsAppTemplate();
  return (
    <SendTemplateDialog
      title="Send template"
      draft={detail.data ? previewDraftOf(detail.data) : undefined}
      loadError={detail.error ? getApiError(detail.error).message : undefined}
      onSend={(body) => send.mutateAsync({ id: template.id, body })}
      onSent={onSent}
      onClose={onClose}
    />
  );
}
