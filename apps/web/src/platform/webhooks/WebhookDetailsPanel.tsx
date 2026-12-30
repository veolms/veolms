import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PowerIcon as Power } from "@phosphor-icons/react/Power";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { WebhookEndpointSummary } from "@veolms/contracts";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/Button";
import { LoadError } from "../../components/LoadError";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { SidePanelHeader } from "../../components/SidePanel";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { getApiError } from "../../lib/api-error";
import { useWebhook, type useDeleteWebhook } from "../../services/webhooks";
import { formatLinkDate } from "../../settings/links/linkStyles";
import { NewWebhookSecret } from "./NewWebhookSecret";
import type { useWebhookSwitch } from "./TurnOnWebhookModal";
import { WebhookForDevelopers } from "./WebhookForDevelopers";
import { WebhookForm } from "./WebhookForm";
import { StatusLine } from "./StatusLine";
import { WebhookLog } from "./WebhookLog";
import { WebhookMessage } from "./WebhookMessage";
import { WebhookTest } from "./WebhookTest";
import { eventNames, healthOf, messagesWords } from "./webhookWords";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-(--muted)">{label}</dt>
      <dd className="m-0 min-w-0 text-right font-semibold break-words text-(--text)">
        {children}
      </dd>
    </div>
  );
}

/**
 * A webhook in the side panel: how it is doing, what is sent where; turn it
 * on or off, edit (the form takes their place) and delete.
 */
export function WebhookDetailsPanel({
  webhook: summary,
  newSecret,
  onNewSecret,
  power,
  remove,
  onDeleted,
  messageId,
  onOpenMessage,
  setNotice,
}: {
  webhook: WebhookEndpointSummary;
  /** Made a moment ago: shown until it is put away. */
  newSecret: string | null;
  onNewSecret: (secret: string | null) => void;
  /** The list's own, as is `remove`. */
  power: ReturnType<typeof useWebhookSwitch>;
  remove: ReturnType<typeof useDeleteWebhook>;
  onDeleted: (id: string) => void;
  /** The message open in place of the details. */
  messageId: string | null;
  onOpenMessage: (id: string | null) => void;
  setNotice?: (message: string) => void;
}) {
  const query = useWebhook(summary.id);
  const [isEditing, setIsEditing] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOn = summary.state === "on";
  const { waitingCount } = summary;

  if (messageId) {
    return (
      <WebhookMessage
        key={messageId}
        id={messageId}
        webhook={summary}
        onOpen={onOpenMessage}
      />
    );
  }
  if (isEditing && query.data) {
    return (
      <>
        <SidePanelHeader title={summary.name} />
        <WebhookForm
          webhook={query.data}
          onCancel={() => setIsEditing(false)}
          onSaved={() => setIsEditing(false)}
        />
      </>
    );
  }

  return (
    <>
      <SidePanelHeader title={summary.name} />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {newSecret && (
          <NewWebhookSecret
            secret={newSecret}
            onClose={() => onNewSecret(null)}
          />
        )}
        <StatusLine status={healthOf(summary)} />

        {query.data ? (
          <>
            <WebhookTest webhook={summary} />
            <dl className="m-0 divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              <Fact label="Sends to">
                {query.data.address ? (
                  <span className="font-mono text-xs break-all">
                    {query.data.address}
                  </span>
                ) : (
                  "Cannot be read. Edit and paste it again."
                )}
              </Fact>
              <Fact label="Tells it about">
                {eventNames(query.data.eventTypes)}
              </Fact>
              <Fact label="Email and phone">
                {query.data.sendContactDetails ? "Sent" : "Not sent"}
              </Fact>
              <Fact label="Added">{formatLinkDate(query.data.createdAt)}</Fact>
            </dl>
            <WebhookForDevelopers
              webhook={query.data}
              onNewSecret={onNewSecret}
              onError={setError}
            />
            <WebhookLog
              webhook={summary}
              onOpen={onOpenMessage}
              setNotice={setNotice}
            />
          </>
        ) : query.isError ? (
          <LoadError
            subject="this webhook"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <CenteredLoadingSpinner
            label="Loading the webhook"
            className="py-16"
          />
        )}

        {error && (
          <p role="alert" className="text-sm font-semibold text-rose-500">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] p-4">
        <Button
          variant="danger"
          className="h-10 gap-1.5 rounded-[10px] px-3 text-sm font-semibold"
          disabled={remove.isPending}
          onClick={() => setIsConfirmingDelete(true)}
        >
          <Trash size={16} weight="bold" aria-hidden />
          Delete
        </Button>
        <span className="flex-1" />
        <Button
          variant="quiet"
          className="h-10 gap-1.5 rounded-[10px] px-3 text-sm font-semibold"
          disabled={power.isPending || remove.isPending}
          onClick={() => power.set(summary, !isOn)}
        >
          <Power size={16} weight="bold" aria-hidden />
          {isOn ? "Turn off" : "Turn on"}
        </Button>
        <Button
          className="h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
          disabled={!query.data || remove.isPending}
          onClick={() => setIsEditing(true)}
        >
          <PencilSimple size={16} weight="bold" aria-hidden />
          Edit
        </Button>
      </div>

      <ConfirmDeleteModal
        isOpen={isConfirmingDelete}
        title={`Delete ${summary.name}?`}
        message={
          waitingCount
            ? `Nothing more is sent there, and the ${messagesWords(waitingCount)} waiting will not go out. This cannot be undone.`
            : "Nothing more is sent there. This cannot be undone."
        }
        confirmLabel="Delete webhook"
        onClose={() => setIsConfirmingDelete(false)}
        onConfirm={() => {
          setIsConfirmingDelete(false);
          // Not `mutate`'s callbacks: the refreshed list removes this panel
          // before they would run.
          void remove.mutateAsync(summary.id).then(
            () => onDeleted(summary.id),
            (caught) => setError(getApiError(caught).message),
          );
        }}
      />
    </>
  );
}
