import type { Icon } from "@phosphor-icons/react";
import { ArrowsSplitIcon as ArrowsSplit } from "@phosphor-icons/react/ArrowsSplit";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { ChatTextIcon as ChatText } from "@phosphor-icons/react/ChatText";
import { GraduationCapIcon as GraduationCap } from "@phosphor-icons/react/GraduationCap";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { RobotIcon as Robot } from "@phosphor-icons/react/Robot";
import { TextTIcon as TextT } from "@phosphor-icons/react/TextT";
import { TicketIcon as Ticket } from "@phosphor-icons/react/Ticket";
import type { VeoAgentFeatureId, VeoAgentFeatureMode } from "@veolms/contracts";
import { Link } from "react-router";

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
import { VeoAreas } from "./VeoAreas";
import { VeoCorrections } from "./VeoCorrections";
import { VeoHelpAnswers } from "./VeoHelpAnswers";
import { VeoOverview } from "./VeoOverview";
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
  written_tickets: {
    label: "Write ticket titles and summaries",
    note: "DeepSeek writes a short title, and a summary of a long report. The learner's own words stay below it. Needs a DeepSeek key.",
    icon: TextT,
  },
  written_questions: {
    label: "Write follow-up questions",
    note: "When something is missing, DeepSeek words Veo's question in the learner's language. Needs a DeepSeek key.",
    icon: Question,
  },
  draft_replies: {
    label: "Draft replies for the team",
    note: "A button on a support ticket fills the reply box with a draft, from the approved answers and similar solved tickets. Someone on the team checks and sends it. Needs a DeepSeek key.",
    icon: ChatText,
  },
  correction_examples: {
    label: "Learn from corrections",
    note: "Veo sorts a message with the help of the examples you approved below. It never picks a person from them.",
    icon: GraduationCap,
  },
  separate_problems: {
    label: "Find separate problems",
    note: "When one message holds two different problems, Veo makes a card for each. The person sees the split and can keep them together. A list of steps always stays one.",
    icon: ArrowsSplit,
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

/** Drafts are asked for by the team: there is nobody else to have them. */
const modesOf = (id: VeoAgentFeatureId) =>
  id === "draft_replies"
    ? MODES.filter(([mode]) => mode === "off" || mode === "team")
    : MODES;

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
  // There is no agent on this platform, or they are no admin.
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
      <VeoOverview />
      {query.data ? (
        <div className="settings-row-list">
          {query.data.features.map(({ id, mode }) => {
            // A server newer than this page has a part it does not know.
            if (!Object.hasOwn(PARTS, id)) return null;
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
                  options={modesOf(id)}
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
      <p className="mt-4 text-sm text-(--muted)">
        <Link
          to="/support-inbox/veo"
          className="font-semibold text-(--accent-ink,var(--accent))"
        >
          Read learners&rsquo; chats with Veo
        </Link>{" "}
        and take one over to answer yourself.
      </p>
      <VeoHelpAnswers setNotice={setNotice} />
      <VeoCorrections setNotice={setNotice} />
      <VeoAreas setNotice={setNotice} />
    </section>
  );
}
