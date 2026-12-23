import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { BrowserIcon as Browser } from "@phosphor-icons/react/Browser";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { StopIcon as Stop } from "@phosphor-icons/react/Stop";
import { TerminalWindowIcon as TerminalWindow } from "@phosphor-icons/react/TerminalWindow";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import {
  ASSISTANT_EFFORTS,
  type AssistantCard as Card,
  type AssistantImageBlock,
  type AssistantPlanBlock,
  type AssistantReplyBlock,
  type AssistantToolBlock,
  type ChatAttachment,
} from "@veolms/contracts";
import { useEffect, useState, type ReactNode } from "react";

import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import {
  useAssistantName,
  useStopAssistantCard,
} from "../../services/assistant";
import { MessageText } from "../MessageText";
import { ReplyPictures } from "./ReplyPictures";

/** Where a reply's pictures come from, and the viewer that opens them. */
export interface ReplyPictureSource {
  /** The picture's file (null: its file message has not loaded yet). */
  pictureOf: (block: AssistantImageBlock) => ChatAttachment | null;
  /** Opens the viewer on `index` of `pictures`. */
  open: (pictures: ChatAttachment[], index: number) => void;
}

const FINISHED: ReadonlySet<Card["state"]> = new Set([
  "done",
  "failed",
  "stopped",
]);

/** The time now, every second while something is running. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/** "4s", "1m 12s", "1h 3m". */
export function shortDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function elapsed(from: string | null, to: string | null, now: number) {
  if (!from) return null;
  const start = Date.parse(from);
  const end = to ? Date.parse(to) : now;
  return Number.isFinite(start) && Number.isFinite(end) ? end - start : null;
}

/** "claude-sonnet-5-5" → "Sonnet 5.5". */
export function modelLabel(model: string | null): string | null {
  if (!model) return null;
  const match = /(opus|sonnet|haiku|fable)-(\d+)-(\d+)/u.exec(model);
  if (!match) return model;
  const name = match[1]!;
  return `${name[0]!.toUpperCase()}${name.slice(1)} ${match[2]}.${match[3]}`;
}

function ToolIcon({ tool }: { tool: string }) {
  const props = { size: 15, "aria-hidden": true, className: "shrink-0" };
  if (tool === "Bash") return <TerminalWindow {...props} />;
  if (tool === "Read") return <FileText {...props} />;
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool))
    return <PencilSimple {...props} />;
  if (tool === "Grep" || tool === "Glob") return <MagnifyingGlass {...props} />;
  if (tool === "WebFetch" || tool === "WebSearch") return <Globe {...props} />;
  if (tool.startsWith("mcp__playwright")) return <Browser {...props} />;
  return <GearSix {...props} />;
}

function StateMark({ state }: { state: "running" | "done" | "failed" }) {
  if (state === "running")
    return (
      <CircleNotch
        size={14}
        className="shrink-0 animate-spin text-(--accent-ink,var(--accent)) motion-reduce:animate-none"
        aria-label="running"
      />
    );
  if (state === "failed")
    return (
      <XCircle
        size={14}
        weight="fill"
        className="shrink-0 text-(--danger)"
        aria-label="failed"
      />
    );
  return (
    <CheckCircle
      size={14}
      weight="fill"
      className="shrink-0 text-(--success)"
      aria-label="done"
    />
  );
}

/** A fold: a summary line that opens to show more (Claude app steps). */
function Fold({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-1 py-1 text-left text-[0.84rem] text-(--muted) hover:bg-(--chat-hover) hover:text-(--text)"
      >
        {summary}
        <CaretRight
          size={12}
          aria-hidden="true"
          className={cn(
            "ml-auto shrink-0 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? <div className="mt-1 mb-1 pl-6">{children}</div> : null}
    </div>
  );
}

function ToolStep({ block, now }: { block: AssistantToolBlock; now: number }) {
  const time = elapsed(block.startedAt, block.endedAt, now);
  const summary = (
    <>
      <ToolIcon tool={block.tool} />
      <span
        className={cn(
          "min-w-0 truncate",
          block.state === "running" && "text-(--text)",
        )}
      >
        {block.title}
      </span>
      {time !== null && (block.state === "running" || time >= 2000) ? (
        <span className="shrink-0 text-[0.75rem] tabular-nums">
          {shortDuration(time)}
        </span>
      ) : null}
      <StateMark state={block.state} />
    </>
  );
  if (!block.detail && !block.output) {
    return (
      <div className="flex min-w-0 items-center gap-2 px-1 py-1 text-[0.84rem] text-(--muted)">
        {summary}
      </div>
    );
  }
  return (
    <Fold summary={summary}>
      {block.detail ? (
        <pre className="m-0 max-h-40 overflow-auto rounded-md bg-(--chat-hover) px-2.5 py-1.5 font-mono text-[0.76rem] leading-snug whitespace-pre-wrap break-all text-(--text)">
          {block.detail}
        </pre>
      ) : null}
      {block.output ? (
        <pre className="m-0 mt-1 max-h-56 overflow-auto rounded-md border border-(--chat-line) px-2.5 py-1.5 font-mono text-[0.74rem] leading-snug whitespace-pre-wrap break-all text-(--muted)">
          {block.output}
        </pre>
      ) : null}
    </Fold>
  );
}

/** Several steps in a row: "Ran 4 steps", open while one is running. */
function ToolGroup({
  blocks,
  now,
}: {
  blocks: AssistantToolBlock[];
  now: number;
}) {
  const running = blocks.some((block) => block.state === "running");
  const failed = blocks.filter((block) => block.state === "failed").length;
  if (blocks.length === 1) return <ToolStep block={blocks[0]!} now={now} />;
  if (running) {
    // While working: the earlier steps fold away, the live one shows.
    const live = blocks.filter((block) => block.state === "running");
    const before = blocks.length - live.length;
    return (
      <div className="flex min-w-0 flex-col">
        {before > 0 ? (
          <Fold
            summary={
              <>
                <CheckCircle
                  size={15}
                  aria-hidden="true"
                  className="shrink-0"
                />
                <span>
                  {before === 1 ? "1 step done" : `${before} steps done`}
                </span>
              </>
            }
          >
            {blocks
              .filter((block) => block.state !== "running")
              .map((block) => (
                <ToolStep key={block.id} block={block} now={now} />
              ))}
          </Fold>
        ) : null}
        {live.map((block) => (
          <ToolStep key={block.id} block={block} now={now} />
        ))}
      </div>
    );
  }
  return (
    <Fold
      summary={
        <>
          <ListChecks size={15} aria-hidden="true" className="shrink-0" />
          <span>
            {`${blocks.length} steps`}
            {failed > 0 ? `, ${failed} failed` : ""}
          </span>
        </>
      }
    >
      {blocks.map((block) => (
        <ToolStep key={block.id} block={block} now={now} />
      ))}
    </Fold>
  );
}

function PlanList({ block }: { block: AssistantPlanBlock }) {
  const done = block.items.filter((item) => item.state === "done").length;
  const total = block.items.length;
  return (
    <section
      aria-label="Plan"
      className="rounded-xl border border-(--chat-line) px-3 py-2.5"
    >
      <div className="mb-2 flex items-center gap-2 text-[0.8rem] font-semibold text-(--text)">
        <ListChecks size={15} aria-hidden="true" />
        Plan
        <span className="ml-auto font-normal text-(--muted) tabular-nums">
          {done} of {total}
        </span>
      </div>
      <div
        className="mb-2.5 h-1 overflow-hidden rounded-full bg-(--chat-hover)"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label="Plan progress"
      >
        <div
          className="h-full rounded-full bg-(--accent) transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${total ? (done / total) * 100 : 0}%` }}
        />
      </div>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {block.items.map((item, index) => (
          <li
            key={`${index}-${item.text}`}
            className={cn(
              "flex items-start gap-2 text-[0.84rem]",
              item.state === "done"
                ? "text-(--muted) line-through decoration-(--chat-line-strong)"
                : "text-(--text)",
              item.state === "active" && "font-medium",
            )}
          >
            {item.state === "done" ? (
              <CheckCircle
                size={16}
                weight="fill"
                className="mt-px shrink-0 text-(--success)"
                aria-hidden="true"
              />
            ) : item.state === "active" ? (
              <CircleNotch
                size={16}
                className="mt-px shrink-0 animate-spin text-(--accent-ink,var(--accent)) motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Circle
                size={16}
                className="mt-px shrink-0 text-(--muted)"
                aria-hidden="true"
              />
            )}
            <span className="min-w-0 break-words">{item.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Thinking({
  block,
  now,
}: {
  block: Extract<AssistantReplyBlock, { type: "thinking" }>;
  now: number;
}) {
  const time = elapsed(block.startedAt, block.endedAt, now);
  const live = block.endedAt === null;
  return (
    <Fold
      summary={
        <>
          <Lightbulb size={15} aria-hidden="true" className="shrink-0" />
          <span
            className={cn(live && "animate-pulse motion-reduce:animate-none")}
          >
            {live ? "Thinking…" : `Thought for ${shortDuration(time ?? 0)}`}
          </span>
        </>
      }
    >
      <p className="m-0 text-[0.84rem] whitespace-pre-wrap text-(--muted) italic">
        {block.text || "…"}
      </p>
    </Fold>
  );
}

function Notice({
  block,
}: {
  block: Extract<AssistantReplyBlock, { type: "notice" }>;
}) {
  const Icon =
    block.tone === "error"
      ? XCircle
      : block.tone === "warning"
        ? Warning
        : Info;
  return (
    <p
      className={cn(
        "m-0 flex items-start gap-2 text-[0.84rem]",
        block.tone === "error"
          ? "text-(--danger)"
          : block.tone === "warning"
            ? "text-(--warning)"
            : "text-(--muted)",
      )}
    >
      <Icon size={16} aria-hidden="true" className="mt-px shrink-0" />
      <span className="min-w-0 break-words">
        <MessageText text={block.text} />
      </span>
    </p>
  );
}

type Group =
  | {
      kind: "tools";
      id: string;
      blocks: AssistantToolBlock[];
      /** Screenshots taken by these steps: thumbnails under them. */
      images: AssistantImageBlock[];
    }
  | { kind: "images"; id: string; images: AssistantImageBlock[] }
  | { kind: "block"; id: string; block: AssistantReplyBlock };

/**
 * Steps in a row are one group, as the Claude app folds them; pictures
 * join the steps they came with, or make a row of their own.
 */
function groupBlocks(blocks: readonly AssistantReplyBlock[]): Group[] {
  const groups: Group[] = [];
  for (const block of blocks) {
    const last = groups.at(-1);
    if (block.type === "tool") {
      if (last?.kind === "tools") last.blocks.push(block);
      else
        groups.push({
          kind: "tools",
          id: block.id,
          blocks: [block],
          images: [],
        });
    } else if (block.type === "image") {
      if (last?.kind === "tools" || last?.kind === "images")
        last.images.push(block);
      else groups.push({ kind: "images", id: block.id, images: [block] });
    } else if (block.type === "text" && !block.text.trim()) {
      continue;
    } else {
      groups.push({ kind: "block", id: block.id, block });
    }
  }
  return groups;
}

/** What the top line says, and the live step's name. */
function statusText(card: Card, blocks: readonly AssistantReplyBlock[]) {
  if (card.stopRequested && !FINISHED.has(card.state)) return "Stopping…";
  switch (card.state) {
    case "queued":
      return "Waiting for its turn…";
    case "waiting":
      return "Waiting for your answer";
    case "done":
      return "Done";
    case "failed":
      return "Didn't finish";
    case "stopped":
      return "Stopped";
    case "running": {
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const block = blocks[i]!;
        if (block.type === "tool" && block.state === "running")
          return `${block.title}…`;
        if (block.type === "thinking" && block.endedAt === null)
          return "Thinking…";
        if (block.type === "text") return "Writing…";
      }
      return "Starting…";
    }
  }
}

/**
 * Claude's reply as in the Claude app: words streaming with a caret, the
 * plan as a checklist with progress, each step (command, file, search)
 * with a live timer and its output folded away, thinking, pictures where
 * they appear, a question back, notes; a status line with the time so
 * far, links, the model, and Stop while it works.
 */
export function AssistantBlocksReply({
  card,
  onError,
  pictures,
}: {
  card: Card;
  onError: (message: string) => void;
  /** Absent: pictures are left out (no viewer here). */
  pictures?: ReplyPictureSource;
}) {
  const stop = useStopAssistantCard(card.roomId);
  const name = useAssistantName();
  const finished = FINISHED.has(card.state);
  const working = !finished && card.state !== "waiting";
  const stopping = card.stopRequested && !finished;
  const now = useNow(working);
  const groups = groupBlocks(card.blocks);
  const total = elapsed(card.startedAt, card.finishedAt, now);
  const steps = card.blocks.filter((block) => block.type === "tool").length;
  const lastText = [...groups]
    .reverse()
    .find((group) => group.kind === "block")?.id;
  const caretOn =
    working &&
    groups.at(-1)?.kind === "block" &&
    groups.at(-1)?.id === lastText;
  const model = modelLabel(card.model);
  const effort = card.effort
    ? ASSISTANT_EFFORTS.find((item) => item.id === card.effort)?.label
    : null;
  // Every picture of the reply, in order: the viewer swipes through all.
  const showPictures = (
    images: AssistantImageBlock[],
    size: "step" | "row",
  ) => {
    if (!pictures || images.length === 0) return null;
    return (
      <ReplyPictures
        size={size}
        pictures={images.map((image) => pictures.pictureOf(image))}
        onOpen={(picture) => {
          const all = card.blocks
            .filter((block) => block.type === "image")
            .map((block) => pictures.pictureOf(block))
            .filter((item): item is ChatAttachment => item !== null);
          pictures.open(
            all,
            Math.max(
              0,
              all.findIndex((item) => item.id === picture.id),
            ),
          );
        }}
      />
    );
  };

  return (
    <section
      aria-label={`${name}'s reply: ${card.title}`}
      className="flex w-full min-w-0 flex-col gap-1.5 py-0.5"
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-[0.8rem] font-medium",
          card.state === "failed" ? "text-(--danger)" : "text-(--muted)",
        )}
        aria-live="polite"
      >
        {working && !stopping ? (
          <CircleNotch
            size={13}
            className="shrink-0 animate-spin text-(--accent-ink,var(--accent)) motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : finished && card.state === "done" ? (
          <CheckCircle
            size={13}
            weight="fill"
            className="shrink-0 text-(--success)"
            aria-hidden="true"
          />
        ) : null}
        <span className="min-w-0 truncate">
          {statusText(card, card.blocks)}
        </span>
        {total !== null && card.state !== "queued" ? (
          <span className="shrink-0 tabular-nums">
            · {shortDuration(total)}
          </span>
        ) : null}
      </div>

      {groups.map((group) => {
        if (group.kind === "tools")
          return (
            <div key={group.id} className="flex min-w-0 flex-col gap-1">
              <ToolGroup blocks={group.blocks} now={now} />
              {showPictures(group.images, "step")}
            </div>
          );
        if (group.kind === "images")
          return <div key={group.id}>{showPictures(group.images, "row")}</div>;
        const { block } = group;
        switch (block.type) {
          case "text":
            return (
              <div
                key={block.id}
                className="min-w-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap text-(--text)"
              >
                <MessageText text={block.text} />
                {caretOn && block.id === lastText ? (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 inline-block h-[1.05em] w-[0.45em] translate-y-[0.15em] animate-pulse rounded-[2px] bg-(--accent) motion-reduce:animate-none"
                  />
                ) : null}
              </div>
            );
          case "thinking":
            return <Thinking key={block.id} block={block} now={now} />;
          case "plan":
            return <PlanList key={block.id} block={block} />;
          case "question":
            return (
              <div
                key={block.id}
                className="rounded-xl border border-(--accent) bg-(--accent-soft) px-3 py-2.5"
              >
                <p className="m-0 mb-1 flex items-center gap-1.5 text-[0.78rem] font-semibold text-(--accent-ink)">
                  <Question size={15} aria-hidden="true" />
                  {name} asks
                </p>
                <div className="text-(--text)">
                  <MessageText text={block.text} />
                </div>
                <p className="m-0 mt-1.5 text-[0.76rem] text-(--muted)">
                  Reply to this message to answer.
                </p>
              </div>
            );
          case "notice":
            return <Notice key={block.id} block={block} />;
          default:
            return null;
        }
      })}

      {working && groups.length === 0 ? (
        <p className="m-0 animate-pulse text-[0.9rem] text-(--muted) motion-reduce:animate-none">
          {name} is looking into it…
        </p>
      ) : null}

      {card.links.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {card.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--chat-line-strong) px-3 text-[0.8rem] font-medium text-(--accent-ink) no-underline hover:bg-(--chat-hover)"
            >
              {link.label}
              <ArrowSquareOut size={13} aria-hidden="true" />
            </a>
          ))}
        </div>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[0.74rem] text-(--muted)">
        {!finished ? (
          <button
            type="button"
            disabled={stopping || stop.isPending}
            onClick={() =>
              stop.mutate(card.id, {
                onError: (error) => onError(getApiError(error).message),
              })
            }
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-(--chat-line-strong) bg-transparent px-2.5 text-[0.78rem] font-medium text-(--text) hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-60"
          >
            <Stop size={13} weight="fill" aria-hidden="true" />
            {stopping ? "Stopping…" : "Stop"}
          </button>
        ) : null}
        {model ? <span>{model}</span> : null}
        {effort ? <span>· {effort} effort</span> : null}
        {finished && steps > 0 ? (
          <span>· {steps === 1 ? "1 step" : `${steps} steps`}</span>
        ) : null}
      </div>
    </section>
  );
}
