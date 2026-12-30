import type { Icon } from "@phosphor-icons/react";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { RobotIcon as Robot } from "@phosphor-icons/react/Robot";
import { TicketIcon as Ticket } from "@phosphor-icons/react/Ticket";
import type { VeoAgentFeatureId, VeoAgentFeatureMode } from "@veolms/contracts";

import { getApiError } from "../lib/api-error";
import {
  useSetVeoAgentFeature,
  useVeoAgentFeatures,
} from "../services/veo-agent";
import {
  SETTINGS_SELECT_TRIGGER,
  SettingRow,
} from "../settings/SettingsControls";
import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import { VeoHelpAnswers } from "./VeoHelpAnswers";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";

const PARTS: Record<
  VeoAgentFeatureId,
  { label: string; note: string; icon: Icon }
> = {
  history: {
    label: "Read recent messages",
    note: "Veo also reads the last few messages of the chat, so a short reply makes sense to it.",
    icon: ChatsCircle,
  },
  ticket_matching: {
    label: "Match open tickets",
    note: "When a message is about a ticket the person already sent, Veo offers to add it there.",
    icon: Ticket,
  },
  help_answers: {
    label: "Send help answers",
    note: "Veo answers how-to questions with the approved answers below. While this is off, it uses its six built-in ones.",
    icon: Lifebuoy,
  },
};

const MODES: readonly ThemedSelectOption<VeoAgentFeatureMode>[] = [
  ["off", "Off"],
  [
    "trial",
    "Test silently",
    { subtitle: "Nobody sees it. Veo only notes what it would do" },
  ],
  ["team", "On for the team", { subtitle: "Learners don't have it yet" }],
  ["all", "On for everyone"],
];

/** Platform → AI: the Veo Agent's AI parts, each with its own switch. */
export function VeoAgentAiSection({
  rowClassName,
  setNotice,
}: {
  rowClassName: string;
  setNotice?: ((message: string) => void) | undefined;
}) {
  const query = useVeoAgentFeatures();
  const set = useSetVeoAgentFeature();
  // There is no agent on this platform.
  if (query.data === null) return null;
  return (
    <section className="settings-section" aria-labelledby="ai-veo-heading">
      <header className="settings-section__heading mb-3">
        <Robot size={20} weight="duotone" />
        <div>
          <h3 id="ai-veo-heading">Veo Agent</h3>
          <p>
            Each part has its own switch and starts off. Test it silently first,
            then turn it on for your team, then for everyone. Emails, phone
            numbers, payment numbers and sign-in codes are removed before the AI
            reads a message, and files are never sent to it.
          </p>
        </div>
      </header>
      {query.data ? (
        <div className="settings-row-list">
          {query.data.features.map(({ id, mode }) => {
            const { label, note, icon } = PARTS[id];
            return (
              <SettingRow
                key={id}
                className={rowClassName}
                icon={icon}
                label={label}
                note={note}
              >
                <ThemedSelect<VeoAgentFeatureMode>
                  triggerClassName={SETTINGS_SELECT_TRIGGER}
                  id={`veo-agent-${id}`}
                  ariaLabel={label}
                  value={mode}
                  options={MODES}
                  onValueChange={(next) =>
                    set.mutate(
                      { feature: id, mode: next },
                      {
                        onSuccess: () =>
                          setNotice?.(
                            `${label}: ${MODES.find(([value]) => value === next)![1]}.`,
                          ),
                        onError: (error) =>
                          setNotice?.(getApiError(error).message),
                      },
                    )
                  }
                />
              </SettingRow>
            );
          })}
        </div>
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
      <VeoHelpAnswers setNotice={setNotice} />
    </section>
  );
}
