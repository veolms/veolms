import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { HandPalmIcon as HandPalm } from "@phosphor-icons/react/HandPalm";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { XIcon as X } from "@phosphor-icons/react/X";

import { Button } from "../components/Button";
import { ThemedSelect } from "../ThemedSelect";
import { liveClassService } from "../services/workshops";
import {
  fieldClass,
  inputClass,
  selectTriggerClass,
} from "../workshops/workshopHelpers";
import { LIVE_CHAT_MAX_LENGTH } from "./liveMessages";
import { participantInfo, type LiveRoomController } from "./liveRoomController";
import type { LivePanel } from "./LiveControlBar";
import { orderParticipants } from "./LiveStage";
import { LiveInitials } from "./LiveTile";

const panelTitles: Record<LivePanel, string> = {
  people: "People",
  chat: "In-call messages",
  host: "Host controls",
};

export function LivePanelFrame({
  panel,
  onClose,
  children,
}: {
  panel: LivePanel;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-(--surface) text-(--text)">
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h2 className="m-0 text-base font-semibold">{panelTitles[panel]}</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={18} weight="bold" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">{children}</div>
    </div>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="m-0 px-2 pt-3 pb-1.5 text-[12px] font-semibold tracking-wide text-(--muted) uppercase">
      {children}
    </h3>
  );
}

function PersonRow({
  name,
  note,
  children,
}: {
  name: string;
  note?: string | null;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-(--hover)">
      <LiveInitials name={name} className="size-8 text-[12px]" />
      <div className="min-w-0 flex-1">
        <p className="m-0 truncate text-sm font-medium">{name}</p>
        {note ? <p className="m-0 text-[12px] text-(--muted)">{note}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </li>
  );
}

const smallAction =
  "inline-flex h-8 cursor-pointer items-center rounded-full px-3 text-[13px] font-semibold transition-colors";

/** People on the call, raised hands first, as Meet's "Show everyone". */
export function LivePeoplePanel({
  controller,
  onSendToWatching,
  onRemove,
}: {
  controller: LiveRoomController;
  onSendToWatching: (userId: string, name: string) => void;
  onRemove: (userId: string, name: string) => void;
}) {
  const people = orderParticipants(controller);
  const hands = [...controller.hands.values()].sort((a, b) => a.at - b.at);
  const local = controller.room.localParticipant;
  return (
    <>
      {hands.length > 0 ? (
        <>
          <SectionHeading>Raised hands ({hands.length})</SectionHeading>
          <ul className="m-0 list-none p-0">
            {hands.map((hand) => (
              <PersonRow
                key={hand.userId}
                name={hand.name}
                note={hand.userId === controller.self.userId ? "You" : null}
              >
                <HandPalm size={16} weight="fill" className="text-(--accent)" />
                {controller.isHost ? (
                  <button
                    type="button"
                    className={`${smallAction} bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover)`}
                    onClick={() => void controller.lowerHand(hand.userId)}
                  >
                    Lower
                  </button>
                ) : null}
              </PersonRow>
            ))}
          </ul>
        </>
      ) : null}
      <SectionHeading>On the call ({people.length})</SectionHeading>
      <ul className="m-0 list-none p-0">
        {people.map((participant) => {
          const info = participantInfo(participant);
          const name = participant.name || "Guest";
          const isSelf = participant === local;
          const note = [
            isSelf ? "You" : null,
            info.role === "host"
              ? "Host"
              : info.role === "cohost"
                ? "Co-host"
                : null,
          ]
            .filter(Boolean)
            .join(" · ");
          const manage =
            controller.isHost && !isSelf && info.role === "participant";
          return (
            <PersonRow
              key={participant.identity}
              name={name}
              note={note || null}
            >
              {!participant.isMicrophoneEnabled ? (
                <MicrophoneSlash
                  size={16}
                  className="text-(--muted)"
                  aria-label="Microphone off"
                />
              ) : null}
              {manage ? (
                <>
                  <button
                    type="button"
                    className={`${smallAction} bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover)`}
                    onClick={() => onSendToWatching(info.userId, name)}
                  >
                    To watching
                  </button>
                  <button
                    type="button"
                    className={`${smallAction} bg-rose-500/12 text-rose-500 hover:bg-rose-500/20`}
                    onClick={() => onRemove(info.userId, name)}
                  >
                    Remove
                  </button>
                </>
              ) : null}
            </PersonRow>
          );
        })}
      </ul>
      {!controller.isHost ? null : (
        <p className="m-0 px-2 pt-3 text-[12px] text-(--muted)">
          People watching the class stream are not listed here. Their requests
          to join appear in Host controls.
        </p>
      )}
    </>
  );
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** In-call messages (data channel; people who join later see new ones). */
export function LiveChatPanel({
  controller,
}: {
  controller: LiveRoomController;
}) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const count = controller.chat.length;
  useEffect(() => {
    controller.setChatVisible(true);
    return () => controller.setChatVisible(false);
  }, [controller]);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [count]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft;
    setDraft("");
    void controller.sendChat(text);
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="m-0 mx-2 mb-2 rounded-lg bg-(--surface-strong) px-3 py-2 text-[12px] text-(--muted)">
        Messages can be seen by everyone in the class, including people watching
        the stream. They are not saved after the class.
      </p>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2">
        {count === 0 ? (
          <p className="m-0 pt-6 text-center text-sm text-(--muted)">
            No messages yet
          </p>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0">
            {controller.chat.map((message, index) => {
              const previous = controller.chat[index - 1];
              const grouped =
                previous?.userId === message.userId &&
                message.at - previous.at < 60_000;
              return (
                <li key={message.id}>
                  {grouped ? null : (
                    <p className="m-0 text-[13px]">
                      <span className="font-semibold">
                        {message.mine ? "You" : message.name}
                      </span>
                      <span className="ml-2 text-[12px] text-(--muted)">
                        {timeOf(message.at)}
                      </span>
                    </p>
                  )}
                  <p className="m-0 text-sm break-words whitespace-pre-wrap text-(--text-secondary)">
                    {message.text}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <form
        onSubmit={submit}
        className="flex shrink-0 items-center gap-2 px-2 pt-3"
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={LIVE_CHAT_MAX_LENGTH}
          placeholder="Send a message"
          aria-label="Send a message"
          className={`${inputClass} min-w-0 flex-1 rounded-full`}
        />
        <button
          type="submit"
          aria-label="Send message"
          disabled={!draft.trim()}
          className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-(--accent) hover:bg-(--hover) disabled:cursor-default disabled:text-(--muted) disabled:hover:bg-transparent"
        >
          <PaperPlaneRight size={20} weight="fill" />
        </button>
      </form>
    </div>
  );
}

const CAP_PRESETS = ["50", "100", "150"] as const;

/**
 * Host controls: how many may be on the call (changes at once; nobody is
 * removed), who asks to join from the stream, and ending the class.
 */
export function LiveHostPanel({
  controller,
  workshopId,
  sessionId,
  onAdmit,
  onDeny,
  onEndForAll,
  setNotice,
}: {
  controller: LiveRoomController;
  workshopId: string;
  sessionId: string;
  onAdmit: (userId: string, name: string) => void;
  onDeny: (userId: string) => void;
  onEndForAll: () => void;
  setNotice: (message: string) => void;
}) {
  const status = useQuery({
    queryKey: ["live", "status", sessionId],
    queryFn: () => liveClassService.status(workshopId, sessionId),
    refetchInterval: 10_000,
  });
  const [saving, setSaving] = useState(false);
  const asks = [...controller.asks.values()].sort((a, b) => a.at - b.at);
  const cap = status.data?.seatCap;
  const capValue = cap ? String(cap) : "100";
  const options = [
    ...CAP_PRESETS.map((value) => [value, `${value} on the call`] as const),
    ...(cap && !CAP_PRESETS.includes(capValue as (typeof CAP_PRESETS)[number])
      ? [[capValue, `${capValue} on the call`] as const]
      : []),
  ];
  const changeCap = async (value: string) => {
    setSaving(true);
    try {
      await liveClassService.setSeatCap(workshopId, sessionId, Number(value));
      await status.refetch();
      setNotice(`Up to ${value} people can now be on the call.`);
    } catch {
      setNotice("Couldn't change the number of seats. Try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <SectionHeading>Seats on the call</SectionHeading>
      <div className="space-y-3 px-2">
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect
            value={capValue}
            onValueChange={(value) => void changeCap(value)}
            options={options}
            disabled={saving || !status.data}
            ariaLabel="Seats on the call"
            triggerClassName={selectTriggerClass}
          />
        </div>
        <dl className="m-0 grid grid-cols-3 gap-2 text-center">
          {[
            ["On the call", status.data?.liveSeatsUsed],
            ["Watching", status.data?.viewers],
            ["Seats", status.data?.seatCap],
          ].map(([label, value]) => (
            <div
              key={label as string}
              className="rounded-lg bg-(--surface-strong) px-2 py-2"
            >
              <dt className="text-[11px] text-(--muted)">{label}</dt>
              <dd className="m-0 text-base font-semibold">{value ?? "–"}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 text-[12px] text-(--muted)">
          Lowering the number never removes anyone: new people watch the stream
          instead. The stream is{" "}
          {status.data?.streaming ? "running" : "not running"}.
        </p>
      </div>

      <SectionHeading>Waiting to join ({asks.length})</SectionHeading>
      {asks.length === 0 ? (
        <p className="m-0 px-2 text-sm text-(--muted)">
          People watching the stream can ask to join the call. Their requests
          show here.
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {asks.map((ask) => (
            <PersonRow
              key={ask.userId}
              name={ask.name}
              note={`Asked at ${timeOf(ask.at)}`}
            >
              <button
                type="button"
                className={`${smallAction} bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover)`}
                onClick={() => onDeny(ask.userId)}
              >
                Deny
              </button>
              <button
                type="button"
                className={`${smallAction} bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)`}
                onClick={() => onAdmit(ask.userId, ask.name)}
              >
                Admit
              </button>
            </PersonRow>
          ))}
        </ul>
      )}

      <SectionHeading>Class</SectionHeading>
      <div className="px-2">
        <Button variant="danger" className="w-full" onClick={onEndForAll}>
          End class for all
        </Button>
      </div>
    </>
  );
}
