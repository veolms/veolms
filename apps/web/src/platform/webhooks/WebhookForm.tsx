import {
  createWebhookEndpointRequestSchema,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  type CreateWebhookEndpointRequest,
  type WebhookEndpoint,
  type WebhookEndpointWithSecret,
  type WebhookEventType,
} from "@veolms/contracts";
import {
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { Button } from "../../components/Button";
import { CheckboxIndicator } from "../../components/Checkbox";
import { UnsavedPanelGuard } from "../../components/SidePanel";
import { getApiError } from "../../lib/api-error";
import { useCreateWebhook, useUpdateWebhook } from "../../services/webhooks";
import { changedFields } from "../../settings/links/changedFields";
import { linkInputClass } from "../../settings/links/linkStyles";
import { SettingsToggle } from "../../settings/SettingsControls";
import { hostOfAddress, toolOf, WEBHOOKS_GUIDE_URL } from "./webhookWords";

const fieldLabel = "mb-1.5 block text-xs font-semibold text-(--text-secondary)";
const help = "mt-1.5 text-xs leading-5 text-(--muted)";

type Field = "address" | "eventTypes" | "name";
type Errors = Partial<Record<Field, string>>;

function FieldError({ id, children }: { id: string; children?: ReactNode }) {
  return children ? (
    <p
      id={id}
      role="alert"
      className="mt-1.5 text-xs font-semibold text-rose-500"
    >
      {children}
    </p>
  ) : null;
}

/** What most connect first: a new student, and money coming in. */
const FIRST_EVENTS: readonly WebhookEventType[] = [
  "user.registered",
  "payment.completed",
];

/**
 * Adds a webhook, or edits one (`webhook`): the address, what is sent there,
 * and its name, which follows the address until typed over. Not kept on the
 * device while unsaved, as other forms are: an address works like a password.
 */
export function WebhookForm({
  webhook,
  onCancel,
  onSaved,
}: {
  webhook?: WebhookEndpoint;
  onCancel: () => void;
  onSaved: (saved: WebhookEndpoint | WebhookEndpointWithSecret) => void;
}) {
  const [address, setAddress] = useState(webhook?.address ?? "");
  const [name, setName] = useState(webhook?.name ?? null);
  const [eventTypes, setEventTypes] = useState<readonly WebhookEventType[]>(
    webhook?.eventTypes ?? FIRST_EVENTS,
  );
  const [sendContactDetails, setSendContactDetails] = useState(
    webhook?.sendContactDetails ?? true,
  );
  const [isTouched, setIsTouched] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const finishedRef = useRef(false);
  const addressRef = useRef<HTMLInputElement>(null);
  const eventsRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const isSaving = create.isPending || update.isPending;

  const host = hostOfAddress(address);
  const shownName = name ?? (host ? toolOf(host) : "");
  const idSuffix = webhook?.id ?? "new";

  const edit = (field: Field | null, change: () => void) => {
    setIsTouched(true);
    setFailure(null);
    if (field) setErrors((current) => ({ ...current, [field]: undefined }));
    change();
  };

  const showErrors = (found: Errors) => {
    setErrors(found);
    const inputs: [Field, RefObject<HTMLInputElement | null>][] = [
      ["address", addressRef],
      ["eventTypes", eventsRef],
      ["name", nameRef],
    ];
    inputs.find(([field]) => found[field])?.[1].current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const parsed = createWebhookEndpointRequestSchema.safeParse({
      name: shownName,
      address,
      eventTypes,
      sendContactDetails,
    });
    if (!parsed.success) {
      const found: Errors = {};
      for (const { path, message } of parsed.error.issues) {
        found[path[0] as Field] ??= message;
      }
      // The name fills itself in from the address.
      if (found.address && name === null) delete found.name;
      showErrors(found);
      return;
    }
    try {
      const saved = await save(parsed.data);
      finishedRef.current = true;
      onSaved(saved);
    } catch (caught) {
      const { code, message } = getApiError(caught);
      if (code === "WEBHOOK_ADDRESS_NOT_ALLOWED") {
        showErrors({ address: message });
      } else setFailure(message);
    }
  };

  const save = async (body: CreateWebhookEndpointRequest) => {
    if (!webhook) return await create.mutateAsync(body);
    const haveSameEvents =
      body.eventTypes.length === webhook.eventTypes.length &&
      body.eventTypes.every((type) => webhook.eventTypes.includes(type));
    // Only what differs, so a change someone else made meanwhile stays.
    const changes = changedFields(body, {
      name: webhook.name,
      address: webhook.address ?? "",
      eventTypes: haveSameEvents ? body.eventTypes : webhook.eventTypes,
      sendContactDetails: webhook.sendContactDetails,
    });
    return Object.keys(changes).length
      ? await update.mutateAsync({ id: webhook.id, body: changes })
      : webhook;
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      aria-label={webhook ? `Edit ${webhook.name}` : "New webhook"}
    >
      <UnsavedPanelGuard
        unsaved={isTouched}
        allows={() => finishedRef.current}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
        <div>
          <label htmlFor={`webhook-address-${idSuffix}`} className={fieldLabel}>
            Address to send to
          </label>
          <input
            ref={addressRef}
            id={`webhook-address-${idSuffix}`}
            className={linkInputClass}
            type="url"
            inputMode="url"
            value={address}
            onChange={(event) =>
              edit("address", () => setAddress(event.target.value))
            }
            placeholder="https://"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(errors.address)}
            aria-describedby={`webhook-address-help-${idSuffix} webhook-address-error-${idSuffix}`}
          />
          <FieldError id={`webhook-address-error-${idSuffix}`}>
            {errors.address}
          </FieldError>
          <p id={`webhook-address-help-${idSuffix}`} className={help}>
            Zapier, Pabbly Connect, Make and n8n give you this address when you
            start with a webhook there.{" "}
            <a
              href={WEBHOOKS_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-(--accent-ink,var(--accent))"
            >
              Show me how
            </a>
          </p>
        </div>

        <fieldset
          aria-describedby={`webhook-events-error-${idSuffix}`}
          className="min-w-0"
        >
          <legend className={fieldLabel}>Tell it about</legend>
          <div className="-mx-2.5 grid">
            {WEBHOOK_EVENT_TYPES.map((type, index) => {
              const checked = eventTypes.includes(type);
              const { name: label, description } = WEBHOOK_EVENT_LABELS[type];
              return (
                <label
                  key={type}
                  className="relative flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-(--hover) has-focus-visible:outline-2 has-focus-visible:outline-(--accent)"
                >
                  <input
                    ref={index === 0 ? eventsRef : undefined}
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    onChange={() =>
                      edit("eventTypes", () =>
                        setEventTypes(
                          checked
                            ? eventTypes.filter((item) => item !== type)
                            : [...eventTypes, type],
                        ),
                      )
                    }
                  />
                  <CheckboxIndicator checked={checked} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-(--text)">
                      {label}
                    </span>
                    <span className="block text-xs leading-5 text-(--muted)">
                      {description}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <FieldError id={`webhook-events-error-${idSuffix}`}>
            {errors.eventTypes}
          </FieldError>
        </fieldset>

        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="m-0 text-sm font-semibold text-(--text)">
              Send email and phone number
            </p>
            <p className={`${help} mt-0.5!`}>
              The tool needs these to email or message your students. Off, it
              gets their name only.
            </p>
          </div>
          <SettingsToggle
            checked={sendContactDetails}
            label="Send email and phone number"
            onChange={(on) => edit(null, () => setSendContactDetails(on))}
          />
        </div>

        <div>
          <label htmlFor={`webhook-name-${idSuffix}`} className={fieldLabel}>
            Name
          </label>
          <input
            ref={nameRef}
            id={`webhook-name-${idSuffix}`}
            className={linkInputClass}
            value={shownName}
            maxLength={80}
            onChange={(event) =>
              edit("name", () => setName(event.target.value))
            }
            placeholder="Zapier"
            autoComplete="off"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={`webhook-name-error-${idSuffix}`}
          />
          <FieldError id={`webhook-name-error-${idSuffix}`}>
            {errors.name}
          </FieldError>
        </div>

        {failure && (
          <p role="alert" className="text-sm font-semibold text-rose-500">
            {failure}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] p-4">
        <Button
          variant="quiet"
          className="h-10 rounded-[10px] px-4 text-sm font-semibold"
          onClick={() => {
            finishedRef.current = true;
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={isSaving}
          className="h-10 rounded-[10px] px-4 text-sm font-semibold disabled:opacity-60"
        >
          {isSaving ? "Saving…" : webhook ? "Save changes" : "Add webhook"}
        </Button>
      </div>
    </form>
  );
}
