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
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-8 text-center">
      <ChatAvatar name="VeoLMS Agent" assistant size="xl" />
      <h2 className="m-0 text-[1.1rem] font-semibold text-(--text)">
        VeoLMS Agent
      </h2>
      <p className="m-0 text-[0.88rem] text-(--muted)">
        {info.canMakeTasks
          ? "Tell me what needs doing and who it's for, or what went wrong. Type it, or attach a photo, voice note, video or file with a few words as the caption. I'll show you what I understood, and nothing is made until you confirm."
          : "Tell me about a problem or share feedback. Type it, or attach a photo, voice note, video or file with a few words as the caption. I'll show you what I understood and send it to the support team once you confirm."}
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
