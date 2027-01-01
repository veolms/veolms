import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import type { VeoAgentInfoResponse } from "@veolms/contracts";
import { useEffect, useRef } from "react";

import { useOpenVeoAgent } from "../../services/veo-agent";

/**
 * Above the message box of a learner's chat with Veo: that the team can read
 * it, always, and who answers while a team member has taken it over. The
 * server is told once that it was shown; only what is written after that may
 * be read.
 */
export function VeoTeamNotice({ info }: { info: VeoAgentInfoResponse }) {
  const tell = useOpenVeoAgent().mutate;
  const told = useRef(false);
  const unseen = info.noticeSeen === false;
  useEffect(() => {
    if (!unseen || told.current) return;
    told.current = true;
    tell(true, {
      // Asked again when the chat is opened next.
      onError: () => {
        told.current = false;
      },
    });
  }, [unseen, tell]);
  // A server from before this, or a team member's own chat.
  if (info.noticeSeen == null) return null;
  const { takenOver } = info;
  return (
    <div className="border-t border-solid border-(--chat-line) bg-(--chat-panel) px-4 py-2 text-[0.78rem] leading-5 text-(--text-secondary)">
      {takenOver ? (
        <p role="status" className="m-0 font-semibold text-(--text)">
          {takenOver.name ?? "Someone"} from the team is answering. Veo is quiet
          until they are done.
        </p>
      ) : null}
      <p className="m-0 flex items-start gap-1.5">
        <Users size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
        The support team can read this chat and answer here. Don&rsquo;t share
        passwords, sign-in codes or card details.
      </p>
    </div>
  );
}
