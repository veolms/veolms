import { useBrand } from "../store/academyBrand";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  CHAT_SPEECH_KEYTERMS_MAX,
  type ChatUpdateSettingsRequest,
} from "@veolms/contracts";
import { useId, useState } from "react";

import { getApiError } from "../lib/api-error";
import {
  useChatPlatformSettings,
  useUpdateChatPlatformSettings,
} from "../services/chat";
import { ChatSelect, ChatToggle, SettingsRow } from "./ChatControls";
import { LoadError } from "../components/LoadError";

const MINUTE_CHOICES = [15, 30, 60, 90, 120, 180, 240] as const;
const KEYTERM_MAX_LENGTH = 60;

function minutesLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} ${
    hours === 1 ? "hour" : "hours"
  }`;
}

/**
 * Settings › Speak to text (chat managers): on or off for the team, the
 * minutes each person may use a day, and the names the speech service
 * should always spell right (names of people, places, products…).
 */
export function SpeechToTextSettings({
  onToast,
}: {
  onToast: (message: string) => void;
}) {
  const { name: academy } = useBrand();
  const ids = useId();
  const settings = useChatPlatformSettings();
  const update = useUpdateChatPlatformSettings();
  const [draft, setDraft] = useState("");

  const save = (patch: ChatUpdateSettingsRequest, done?: string) =>
    update.mutate(patch, {
      onSuccess: () => {
        if (done) onToast(done);
      },
      onError: (error) =>
        onToast(getApiError(error).message || "Couldn’t save that."),
    });

  if (settings.isError && !settings.data) {
    return (
      <LoadError
        compact
        subject="the Speak to text settings"
        retrying={settings.isFetching}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  const data = settings.data;
  if (!data) {
    return (
      <div className="space-y-3 px-4 py-4" aria-busy="true">
        {[0, 1, 2].map((row) => (
          <div
            key={row}
            className="h-12 animate-pulse rounded-xl bg-(--chat-hover) motion-reduce:animate-none"
          />
        ))}
      </div>
    );
  }

  const terms = data.speechKeyterms;
  const full = terms.length >= CHAT_SPEECH_KEYTERMS_MAX;
  const addTerms = () => {
    // Several at once, separated by commas.
    const added = draft
      .split(",")
      .map((term) => term.trim())
      .filter(
        (term) =>
          term &&
          !terms.some((known) => known.toLowerCase() === term.toLowerCase()),
      );
    if (added.length === 0) {
      setDraft("");
      return;
    }
    if (terms.length + added.length > CHAT_SPEECH_KEYTERMS_MAX) {
      onToast(`The list can have up to ${CHAT_SPEECH_KEYTERMS_MAX} names.`);
      return;
    }
    if (added.some((term) => term.length > KEYTERM_MAX_LENGTH)) {
      onToast(`Each name can be up to ${KEYTERM_MAX_LENGTH} characters.`);
      return;
    }
    save({ speechKeyterms: [...terms, ...added] });
    setDraft("");
  };
  const minuteOptions = (
    MINUTE_CHOICES.includes(
      data.speechMinutesPerDay as (typeof MINUTE_CHOICES)[number],
    )
      ? [...MINUTE_CHOICES]
      : [...MINUTE_CHOICES, data.speechMinutesPerDay].sort((a, b) => a - b)
  ).map((minutes) => [String(minutes), minutesLabel(minutes)] as const);

  return (
    <>
      <p className="m-0 px-4 pt-3 pb-2 text-[0.84rem] leading-snug text-(--muted)">
        Your team can speak a message and get it as text in English, Hindi or
        Hinglish, to check and send. One recording is up to 3 minutes. Only the
        team sees the button; the voice isn’t kept.
      </p>

      <SettingsRow
        title="Speak to text"
        note={
          data.speechToTextEnabled
            ? "On for teachers, staff and chat managers"
            : "Off: nobody sees the button"
        }
      >
        <ChatToggle
          label="Speak to text"
          checked={data.speechToTextEnabled}
          disabled={update.isPending}
          onChange={(next) =>
            save(
              { speechToTextEnabled: next },
              next ? "Speak to text is on." : "Speak to text is off.",
            )
          }
        />
      </SettingsRow>

      <SettingsRow title="Minutes per person" note="Each person, over 24 hours">
        <ChatSelect<string>
          ariaLabel="Speak to text minutes per person each day"
          value={String(data.speechMinutesPerDay)}
          onValueChange={(value) =>
            save({ speechMinutesPerDay: Number(value) }, "Minutes saved.")
          }
          options={minuteOptions}
          width="w-34"
        />
      </SettingsRow>

      <div className="my-1 h-px bg-(--chat-line)" />
      <div className="px-4 pt-3">
        <label
          htmlFor={`${ids}-term`}
          className="block text-[0.95rem] text-(--text)"
        >
          Names to spell right
        </label>
        <p
          id={`${ids}-term-note`}
          className="m-0 mt-0.5 text-[0.78rem] leading-snug text-(--muted)"
        >
          Your academy, courses, people and tools, written the way they should
          appear. Common ones like JavaScript and React are already known.
        </p>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addTerms();
          }}
        >
          <input
            id={`${ids}-term`}
            type="text"
            value={draft}
            disabled={full}
            aria-describedby={`${ids}-term-note`}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={
              full ? "The list is full" : `e.g. ${academy}, BITS Pilani`
            }
            className="h-11 min-w-0 flex-1 rounded-xl border border-solid border-(--chat-line) bg-(--chat-panel) px-3 text-[0.95rem] text-(--text) outline-none focus:border-(--accent) disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={full || !draft.trim() || update.isPending}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border-0 bg-(--accent) px-4 text-[0.9rem] font-medium text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            Add
          </button>
        </form>
        {terms.length > 0 ? (
          <ul
            className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0"
            aria-label="Names to spell right"
          >
            {terms.map((term) => (
              <li
                key={term}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-(--chat-input) pr-1 pl-3 text-[0.85rem] text-(--text)"
              >
                {term}
                <button
                  type="button"
                  aria-label={`Remove ${term}`}
                  disabled={update.isPending}
                  onClick={() =>
                    save({
                      speechKeyterms: terms.filter((known) => known !== term),
                    })
                  }
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:bg-(--chat-hover) hover:text-(--text) disabled:cursor-default disabled:opacity-50"
                >
                  <X size={13} weight="bold" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 mt-3 text-[0.82rem] text-(--muted)">
            No names yet.
          </p>
        )}
        <p className="m-0 mt-2 text-[0.75rem] text-(--muted)">
          {terms.length} of {CHAT_SPEECH_KEYTERMS_MAX}
        </p>
      </div>
    </>
  );
}
