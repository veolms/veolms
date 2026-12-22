import type { VeoAgentInfoResponse } from "@veolms/contracts";

import { ChatAvatar } from "../ChatAvatar";

/**
 * What an empty agent chat shows: what the agent does, and suggestion chips
 * that start the message (the person finishes it by typing, or by attaching
 * a photo, voice note, video or file with a caption).
 */
export function VeoAgentWelcome({
  info,
  onPick,
}: {
  info: VeoAgentInfoResponse;
  onPick: (text: string) => void;
}) {
  const name = info.agent?.name ?? "Veo";
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-8 text-center">
      <ChatAvatar name={name} url={info.agent?.avatarUrl} assistant size="xl" />
      <h2 className="m-0 text-[1.1rem] font-semibold text-(--text)">{name}</h2>
      <p className="m-0 text-[0.88rem] text-(--muted)">
        {info.canMakeTasks
          ? "I'm your team bot. Tell me what needs doing, what to send a learner, or what went wrong. You can add a photo, voice note, video or file with a few words. Nothing happens until you confirm."
          : "I'm your support bot. How may I help you? Tell me about a problem or share an idea. I'll create a support ticket and message you here when it's resolved."}
      </p>
      {!info.ready ? (
        <p className="m-0 text-[0.8rem] text-amber-600 [:root[data-theme=dark]_&]:text-amber-300">
          The AI that reads your messages isn&apos;t switched on yet, so I
          can&apos;t help right now.
        </p>
      ) : null}
      <ul
        className="m-0 flex w-full list-none flex-wrap justify-center gap-2 p-0"
        aria-label="Suggestions"
      >
        {info.suggestions.map((suggestion) => (
          <li key={suggestion.id}>
            <button
              type="button"
              onClick={() => onPick(suggestion.text)}
              className="cursor-pointer rounded-full border border-(--chat-line) bg-(--chat-in) px-3.5 py-2 text-[0.86rem] text-(--text) hover:bg-(--chat-hover)"
            >
              {suggestion.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
