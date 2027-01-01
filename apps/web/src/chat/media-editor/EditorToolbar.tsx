import { ArrowUUpLeftIcon as ArrowUUpLeft } from "@phosphor-icons/react/ArrowUUpLeft";
import { ArrowUUpRightIcon as ArrowUUpRight } from "@phosphor-icons/react/ArrowUUpRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CheckerboardIcon as Checkerboard } from "@phosphor-icons/react/Checkerboard";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { CropIcon as Crop } from "@phosphor-icons/react/Crop";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { MagicWandIcon as MagicWand } from "@phosphor-icons/react/MagicWand";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { ShapesIcon as Shapes } from "@phosphor-icons/react/Shapes";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { StickerIcon as Sticker } from "@phosphor-icons/react/Sticker";
import { TextAaIcon as TextAa } from "@phosphor-icons/react/TextAa";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { ComponentType, KeyboardEvent } from "react";

import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { cn } from "../../lib/utils";
import type { SendQuality } from "../mediaQuality";
import { hideScrollbar, ToolButton } from "./controls";
import type { Tool } from "./editorTools";

const TOOLS: readonly {
  id: Tool;
  label: string;
  Icon: ComponentType<{ size?: number }>;
}[] = [
  { id: "crop", label: "Crop and rotate", Icon: Crop },
  { id: "adjust", label: "Filters and adjustments", Icon: MagicWand },
  { id: "draw", label: "Draw", Icon: PencilSimple },
  { id: "text", label: "Text", Icon: TextAa },
  { id: "shape", label: "Shapes", Icon: Shapes },
  { id: "blur", label: "Blur", Icon: Checkerboard },
  { id: "emoji", label: "Add emoji", Icon: Smiley },
  { id: "sticker", label: "Add sticker", Icon: Sticker },
];

/** Left and right move between a toolbar's buttons, as screen readers say. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ),
  ];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  const step = event.key === "ArrowRight" ? 1 : -1;
  buttons[(at + step + buttons.length) % buttons.length]?.focus();
}

export interface EditorToolbarProps {
  /** Too narrow for one row: tools get a row of their own. */
  narrow: boolean;
  /** A small phone: Done is a round tick, so the top row fits. */
  compact: boolean;
  /** Too low for a second row with a tool open: everything in one. */
  oneRow: boolean;
  tool: Tool | null;
  /** The photo can be drawn on (a GIF or a video can't). */
  editable: boolean;
  stickers: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Undo and redo are of use here at all (photos and videos). */
  hasHistory: boolean;
  quality: SendQuality | null;
  canCopy: boolean;
  busy: "copy" | "download" | null;
  title: string;
  onClose: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onTool: (tool: Tool | null) => void;
  onQuality: () => void;
  onCopy: () => void;
  onDownload: () => void;
  /** A tool is about to be opened: the picture is made ready. */
  onNear: () => void;
}

/**
 * The send screen's top: close, undo and redo, the tools, HD, copy and
 * download. With a tool open, Done, copy and download take a second row.
 */
export function EditorToolbar(props: EditorToolbarProps) {
  const {
    narrow,
    tool,
    editable,
    stickers,
    quality,
    canCopy,
    busy,
    title,
    onTool,
  } = props;

  const history = props.hasHistory ? (
    <>
      <ToolButton
        label="Undo"
        shortcut="Mod+Z"
        disabled={!props.canUndo}
        onClick={props.onUndo}
      >
        <ArrowUUpLeft size={22} />
      </ToolButton>
      <ToolButton
        label="Redo"
        shortcut="Mod+Y"
        disabled={!props.canRedo}
        onClick={props.onRedo}
      >
        <ArrowUUpRight size={22} />
      </ToolButton>
    </>
  ) : null;

  const tools = editable
    ? TOOLS.filter((item) => item.id !== "sticker" || stickers).map(
        ({ id, label, Icon }) => (
          <ToolButton
            key={id}
            label={label}
            pressed={tool === id}
            onClick={() => onTool(tool === id ? null : id)}
          >
            <Icon size={22} />
          </ToolButton>
        ),
      )
    : null;

  const hd = quality ? (
    // WhatsApp's HD button: off sends a smaller copy (Standard), on sends
    // photos large and videos and audio as they are.
    <button
      type="button"
      aria-pressed={quality === "hd"}
      aria-label="HD quality"
      title={
        quality === "hd"
          ? "HD: best quality, larger files"
          : "Standard: smaller files that send faster. Turn on for HD."
      }
      onClick={props.onQuality}
      className={cn(
        "mx-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-solid px-1.5 text-[0.72rem] font-bold tracking-wide transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
        quality === "hd"
          ? "border-transparent bg-(--accent) text-(--on-accent)"
          : "border-(--chat-line-strong) bg-transparent text-(--muted) hover:bg-(--chat-hover) hover:text-(--text)",
      )}
    >
      HD
    </button>
  ) : null;

  const save = (
    <>
      {canCopy ? (
        <ToolButton
          label="Copy"
          disabled={busy !== null}
          onClick={props.onCopy}
        >
          {busy === "copy" ? (
            <LoadingSpinnerIcon size={18} />
          ) : (
            <Copy size={22} />
          )}
        </ToolButton>
      ) : null}
      <ToolButton
        label="Download"
        disabled={busy !== null}
        onClick={props.onDownload}
      >
        {busy === "download" ? (
          <LoadingSpinnerIcon size={18} />
        ) : (
          <DownloadSimple size={22} />
        )}
      </ToolButton>
    </>
  );

  const done = tool ? (
    <button
      type="button"
      aria-label="Done"
      title="Done"
      onClick={() => onTool(null)}
      className={cn(
        "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-[0.86rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
        props.compact ? "ml-0.5 w-9" : "mx-1 px-4.5",
      )}
    >
      {props.compact ? <Check size={19} /> : "Done"}
    </button>
  ) : null;

  const close = (
    <ToolButton label="Close" onClick={props.onClose}>
      <X size={24} />
    </ToolButton>
  );

  if (props.oneRow) {
    return (
      <div
        role="toolbar"
        aria-label="Editing tools"
        onKeyDown={moveFocus}
        onPointerEnter={props.onNear}
        className={cn(
          "flex h-11 shrink-0 items-center overflow-x-auto px-1.5",
          hideScrollbar,
        )}
      >
        {close}
        {history}
        {tools}
        <span className="min-w-0 flex-1" />
        {hd}
        {save}
        {done}
      </div>
    );
  }
  if (narrow) {
    return (
      <div
        role="toolbar"
        aria-label="Editing tools"
        onKeyDown={moveFocus}
        onPointerEnter={props.onNear}
        // The open chat around it already starts below the status bar.
        className="flex shrink-0 flex-col px-1.5 pt-1.5"
      >
        <div className="flex h-11 items-center">
          {close}
          {history}
          <span className="min-w-0 flex-1 truncate px-1 text-center text-[0.82rem] text-(--muted)">
            {editable || props.hasHistory ? null : title}
          </span>
          {hd}
          {save}
          {done}
        </div>
        {tools ? (
          <div
            className={cn(
              "flex h-11 items-center justify-center overflow-x-auto",
              hideScrollbar,
            )}
          >
            {tools}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div
      role="toolbar"
      aria-label="Editing tools"
      onKeyDown={moveFocus}
      onPointerEnter={props.onNear}
      className="flex shrink-0 flex-col px-3 pt-2"
    >
      <div className="flex h-12 items-center">
        <span className="flex min-w-10 flex-1 items-center">{close}</span>
        <span className="flex items-center gap-0.5">
          {history}
          {tools}
          {hd}
          {/* Its room is kept, so no tool moves under the pointer. */}
          <span
            className={cn("flex items-center gap-0.5", tool && "invisible")}
          >
            {save}
          </span>
        </span>
        <span className="min-w-10 flex-1 truncate pl-3 text-right text-[0.8rem] text-(--muted)">
          {title}
        </span>
      </div>
      {tool ? (
        <div className="flex h-11 items-center gap-0.5">
          {done}
          {save}
        </div>
      ) : null}
    </div>
  );
}
