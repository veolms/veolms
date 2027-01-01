import { FileIcon as File } from "@phosphor-icons/react/File";
import type {
  VeoAgentCard,
  VeoConversationMessage,
  VeoConversationSummary,
} from "@veolms/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "../../components/Button";
import { PageBackButton } from "../../components/PageBackButton";
import { TimeAgo } from "../../components/TimeAgo";
import { getApiRequestUrl } from "../../lib/api-client";
import { cn } from "../../lib/utils";
import {
  useReplyInVeoConversation,
  useTakeOverVeoConversation,
  useVeoConversation,
} from "../../services/veo-agent";

const line =
  "border-[color-mix(in_srgb,var(--text)_8%,transparent)] border-solid";

/** One learner's chat with Veo: read it, take it over, answer, hand it back. */
export function VeoConversationView({
  roomId,
  onClose,
}: {
  roomId: string;
  onClose: () => void;
}) {
  const query = useVeoConversation(roomId);
  const newest = query.data?.pages[0];
  const messages =
    query.data?.pages.toReversed().flatMap((page) => page.messages) ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  const lastSeq = messages.at(-1)?.seq;
  // A new message is shown; reading older ones is not interrupted.
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [lastSeq]);

  if (query.error && !newest) {
    return (
      <div className="p-5 text-sm text-(--muted)">
        <BackOnPhone onClose={onClose} />
        <p role="alert">{query.error.message}</p>
      </div>
    );
  }
  if (!newest) {
    return (
      <p role="status" className="m-0 p-5 text-sm text-(--muted)">
        Loading the chat…
      </p>
    );
  }
  const { conversation, cards } = newest;
  return (
    <div className="flex h-[72dvh] min-h-96 flex-col">
      <Header conversation={conversation} onClose={onClose} />
      <div
        ref={scroller}
        role="log"
        aria-label={`Chat with ${conversation.person.name}`}
        tabIndex={0}
        onScroll={({ currentTarget: at }) => {
          atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 80;
        }}
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-4"
      >
        {query.hasNextPage ? (
          <Button
            variant="quiet"
            className="self-center"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading…" : "Older messages"}
          </Button>
        ) : null}
        {messages.map((message) => (
          <Message
            key={message.seq}
            message={message}
            person={conversation.person.name}
          />
        ))}
      </div>
      <OpenCards cards={cards} />
      {conversation.takenOver?.mine ? (
        <ReplyBox
          roomId={roomId}
          name={conversation.person.name}
          draftKey={`${roomId}:${conversation.takenOver.since}`}
        />
      ) : null}
    </div>
  );
}

const BackOnPhone = ({ onClose }: { onClose: () => void }) => (
  <span className="lg:hidden">
    <PageBackButton onClick={onClose} />
  </span>
);

function Header({
  conversation,
  onClose,
}: {
  conversation: VeoConversationSummary;
  onClose: () => void;
}) {
  const act = useTakeOverVeoConversation(conversation.roomId);
  const { takenOver, person } = conversation;
  return (
    <header className={cn("border-b px-4 py-3", line)}>
      <div className="flex flex-wrap items-center gap-2.5">
        <BackOnPhone onClose={onClose} />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-base font-semibold text-(--text)">
            {person.name}
          </h2>
          <p className="m-0 text-sm text-(--muted)" role="status">
            {!takenOver
              ? "Veo is answering"
              : takenOver.mine
                ? "You are answering. Veo is quiet."
                : `${takenOver.name ?? "Someone who left the team"} is answering. Veo is quiet.`}
          </p>
        </div>
        <Button
          variant={takenOver ? "quiet" : "primary"}
          disabled={act.isPending}
          onClick={() => act.mutate(takenOver ? "hand-back" : "take-over")}
        >
          {takenOver ? "Hand back to Veo" : "Take over"}
        </Button>
      </div>
      {act.error ? (
        <p role="alert" className="mt-2 mb-0 text-sm text-red-500">
          {act.error.message}
        </p>
      ) : null}
    </header>
  );
}

function Message({
  message,
  person,
}: {
  message: VeoConversationMessage;
  person: string;
}) {
  const mine = message.from !== "person";
  const by =
    message.from === "person"
      ? person
      : message.from === "team"
        ? `${message.name ?? "The team"} (team)`
        : "Veo";
  return (
    <article
      aria-label={by}
      className={cn(
        "max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm text-(--text)",
        mine
          ? "self-end bg-(--accent)/12"
          : "self-start bg-[color-mix(in_srgb,var(--text)_7%,transparent)]",
      )}
    >
      <p className="m-0 mb-1 flex flex-wrap gap-x-2 text-xs text-(--muted)">
        <span className="font-semibold">{by}</span>
        <TimeAgo value={message.at} />
      </p>
      {message.deleted ? (
        <p className="m-0 text-(--muted) italic">This message was deleted.</p>
      ) : (
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {message.body}
        </p>
      )}
      {message.files.map((file) => (
        <Attachment key={file.id} file={file} />
      ))}
    </article>
  );
}

function Attachment({
  file,
}: {
  file: VeoConversationMessage["files"][number];
}) {
  const url = getApiRequestUrl(file.url.replace(/^\/v1/, ""));
  return (
    <div className="mt-2">
      {file.kind === "audio" ? (
        <audio controls preload="none" src={url} className="max-w-full" />
      ) : null}
      {file.transcript ? (
        <p className="m-0 mt-1 text-(--muted)">“{file.transcript}”</p>
      ) : null}
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex max-w-full items-center gap-1.5 font-semibold text-(--accent-ink,var(--accent)) hover:underline"
      >
        <File size={16} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{file.name}</span>
      </a>
    </div>
  );
}

/** What Veo offered and the learner has not confirmed: theirs to decide. */
function OpenCards({ cards }: { cards: VeoAgentCard[] }) {
  if (cards.length === 0) return null;
  return (
    <section
      aria-label="Open drafts"
      className={cn("max-h-40 overflow-y-auto border-t px-4 py-3", line)}
    >
      <h3 className="m-0 mb-1.5 text-xs font-bold tracking-wider text-(--muted) uppercase">
        Waiting for the learner
      </h3>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm text-(--text)">
        {cards.map((card) => (
          <li key={card.id}>
            {card.draft && "title" in card.draft
              ? `Draft ticket: ${card.draft.title}`
              : (card.question?.text ?? "A message Veo could not read")}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What is typed and not sent, while they look at another chat. */
const drafts = new Map<string, string>();

function ReplyBox({
  roomId,
  name,
  draftKey,
}: {
  roomId: string;
  name: string;
  /** One takeover: nobody finds the words of whoever had the chat before. */
  draftKey: string;
}) {
  const reply = useReplyInVeoConversation(roomId);
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  const keep = (next: string) => {
    if (next) drafts.set(draftKey, next);
    else drafts.delete(draftKey);
    setText(next);
  };
  // The same words tried again are the same message.
  const attempt = useRef<{ body: string; clientId: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  const body = text.trim();
  const send = () => {
    if (!body || reply.isPending) return;
    if (attempt.current?.body !== body) {
      attempt.current = { body, clientId: crypto.randomUUID() };
    }
    reply.mutate(attempt.current, {
      onSuccess: () => {
        attempt.current = null;
        // They may have typed on, here or after opening another chat.
        if ((drafts.get(draftKey) ?? "").trim() === body) keep("");
      },
    });
  };
  return (
    <form
      className={cn("border-t px-4 py-3", line)}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="flex items-end gap-2.5">
        <textarea
          ref={box}
          aria-label={`Message to ${name}`}
          placeholder={`Write to ${name}`}
          value={text}
          rows={2}
          maxLength={4000}
          onChange={(event) => keep(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              send();
            }
          }}
          className="min-h-10 min-w-0 flex-1 resize-y rounded-lg border border-solid border-[color-mix(in_srgb,var(--text)_16%,transparent)] bg-transparent px-3 py-2 text-sm text-(--text) outline-none focus-visible:border-(--accent)"
        />
        <Button type="submit" disabled={!body || reply.isPending}>
          {reply.isPending ? "Sending…" : "Send"}
        </Button>
      </div>
      {reply.error ? (
        <p role="alert" className="mt-2 mb-0 text-sm text-red-500">
          {reply.error.message}
        </p>
      ) : (
        <p className="mt-1.5 mb-0 text-xs text-(--muted)">
          Sent in Veo&rsquo;s chat with your name.
        </p>
      )}
    </form>
  );
}
