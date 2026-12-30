import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import {
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  type WebhookEndpoint,
  type WebhookEventType,
} from "@veolms/contracts";
import { useState } from "react";

import { Button } from "../../components/Button";
import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { LoadError } from "../../components/LoadError";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import {
  useRenewWebhookSecret,
  useStopPreviousWebhookSecret,
  useWebhookEventTypes,
} from "../../services/webhooks";
import { askFirst } from "../../shell/askFirst";
import { ThemedSelect } from "../../ThemedSelect";
import { WEBHOOKS_GUIDE_URL } from "./webhookWords";

const momentFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const textClass = "m-0 text-xs leading-5 text-(--muted)";

/** Raw text of a message, as it is sent. */
export function MessageText({ text, label }: { text: string; label: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className="m-0 max-h-80 overflow-auto rounded-xl border border-(--border) bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] p-3 font-mono text-xs leading-5 text-(--text-secondary) focus-visible:outline-2 focus-visible:outline-(--accent)"
    >
      {text}
    </pre>
  );
}

function ExampleMessage({ first }: { first: WebhookEventType }) {
  const [type, setType] = useState(first);
  const query = useWebhookEventTypes();
  const example = query.data?.types.find((item) => item.type === type)?.example;
  return (
    <div className="grid gap-2">
      <div className={filterControlClasses}>
        <ThemedSelect
          value={type}
          onValueChange={(value) => setType(value as WebhookEventType)}
          options={WEBHOOK_EVENT_TYPES.map(
            (item) => [item, WEBHOOK_EVENT_LABELS[item].name] as const,
          )}
          ariaLabel="Example of"
          triggerClassName={`${filterSelectTriggerClasses} w-full`}
        />
      </div>
      {example ? (
        <MessageText text={example} label="Example message" />
      ) : query.isError ? (
        <LoadError
          subject="the example"
          compact
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <CenteredLoadingSpinner label="Loading the example" className="py-8" />
      )}
    </div>
  );
}

/** Secret, signing and raw messages: closed at first, most never need it. */
export function WebhookForDevelopers({
  webhook,
  onNewSecret,
  onError,
}: {
  webhook: WebhookEndpoint;
  onNewSecret: (secret: string) => void;
  onError: (message: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const renew = useRenewWebhookSecret();
  const stopOld = useStopPreviousWebhookSecret();
  const endsAt = webhook.previousSecretEndsAt;
  const failed = {
    onError: (error: unknown) => onError(getApiError(error).message),
  };
  return (
    <section>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-10 cursor-pointer items-center gap-1.5 border-none bg-transparent p-0 text-sm font-semibold text-(--accent-ink,var(--accent))"
      >
        For developers
        <CaretDown
          size={14}
          weight="bold"
          aria-hidden
          className={isOpen ? "rotate-180" : undefined}
        />
      </button>
      {isOpen && (
        <div className="mt-2 grid gap-5">
          <div className="grid gap-3">
            <p className={textClass}>
              Every message is signed with a secret, so your own server can
              check that it comes from you.{" "}
              <a
                href={WEBHOOKS_GUIDE_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-(--accent-ink,var(--accent))"
              >
                How to check it
              </a>
            </p>
            {endsAt && (
              <p className={textClass}>
                The old secret still works too, until{" "}
                {momentFormatter.format(new Date(endsAt))}.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="quiet"
                className="h-10 rounded-[10px] px-4 text-sm font-semibold"
                disabled={renew.isPending}
                onClick={() =>
                  askFirst(
                    {
                      title: "Make a new secret?",
                      description:
                        "The old one keeps working for 24 hours, so there is time to put the new one in place. You see the new one only once.",
                      confirmLabel: "Make a new secret",
                    },
                    () =>
                      renew.mutate(webhook.id, {
                        ...failed,
                        onSuccess: ({ secret }) => onNewSecret(secret),
                      }),
                  )
                }
              >
                {renew.isPending ? "Making it…" : "New secret"}
              </Button>
              {endsAt && (
                <Button
                  variant="quiet"
                  className="h-10 rounded-[10px] px-4 text-sm font-semibold"
                  disabled={stopOld.isPending}
                  onClick={() =>
                    askFirst(
                      {
                        title: "Stop the old secret now?",
                        description:
                          "Anything that still checks with the old one will refuse messages.",
                        confirmLabel: "Stop it",
                      },
                      () => stopOld.mutate(webhook.id, failed),
                    )
                  }
                >
                  Stop the old one
                </Button>
              )}
            </div>
          </div>
          <div className="grid gap-2">
            <p className={textClass}>What a message looks like:</p>
            <ExampleMessage
              first={webhook.eventTypes[0] ?? "user.registered"}
            />
          </div>
        </div>
      )}
    </section>
  );
}
