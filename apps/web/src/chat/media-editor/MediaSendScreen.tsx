import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { CHAT_MAX_ATTACHMENTS_PER_MESSAGE } from "@veolms/contracts";
import { hasEdits, type Size } from "@veolms/image-editor";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import type { OutgoingFile } from "../../services/chat";
import { useMediaEdits } from "../../store/chatMediaEdits.store";
import { DiscardFilesDialog } from "../ChatDialogs";
import { ChatIconTheme } from "../ChatControls";
import { formatBytes } from "../chatFormat";
import { canCopyImages } from "../copyImage";
import { LocalPdfPreview } from "../LocalPdfPreview";
import { hasQualityChoice, type SendQuality } from "../mediaQuality";
import { EditorRoom } from "./controls";
import { editedName, renderEditedPhoto, saveFile } from "./editedMedia";
import type { Tool } from "./editorTools";
import { EditorToolbar } from "./EditorToolbar";
import { PhotoEditor, type PhotoEditorHandle } from "./PhotoEditor";
import { forgetPreviews, loadPreview } from "./previewImage";
import { getStickerSource, onStickerSource } from "./stickerSource";
import { ThumbStrip } from "./ThumbStrip";
import { useImageEdits, useVideoEdits } from "./useImageEdits";
import { renderEditedVideo } from "./videoEdits";
import { VideoStage } from "./VideoStage";

/** Wide enough for every tool in one row with the close button. */
const ONE_ROW_WIDTH = 700;
/** Too low for a tool's panel, the caption and the strip together. */
const LOW_HEIGHT = 620;
/** A phone on its side or with its keyboard up: the strip makes room. */
const KEYBOARD_HEIGHT = 420;
/** A small phone: every button a size smaller. */
const TIGHT_WIDTH = 350;
/** Every button in one row when it is that low. */
const LOW_ROW_WIDTH = 600;

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry!.contentRect;
      setSize((had) =>
        had.width === box.width && had.height === box.height
          ? had
          : { width: box.width, height: box.height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== "range") ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/**
 * The screen between picking files and sending them, over the whole chat:
 * the file large, tools to edit a photo, trim for a video, the caption, the
 * strip of files and Send. Loaded only when a file is picked.
 */
export function MediaSendScreen({
  files,
  quality,
  captionBusy,
  caption,
  sendButton,
  onQualityChange,
  onRemove,
  onReorder,
  onClear,
  onLeave,
  onAddMore,
  onNotice,
}: {
  files: OutgoingFile[];
  /** Photos, videos and audio: a smaller copy (Standard) or HD. */
  quality: SendQuality;
  /** A list or panel of the caption is open: Escape closes that first. */
  captionBusy: boolean;
  /** The message box (its text is the caption), with what it opens. */
  caption: ReactNode;
  sendButton: ReactNode;
  onQualityChange: (quality: SendQuality) => void;
  onRemove: (localId: string) => void;
  onReorder: (from: number, to: number) => void;
  onClear: () => void;
  /** Back: out of this screen, with the files and their edits kept. */
  onLeave: () => void;
  onAddMore: () => void;
  /** Something to tell (the chat's own toast). */
  onNotice: (message: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = files.find((f) => f.localId === activeId) ?? files.at(-1)!;
  const [tool, setTool] = useState<Tool | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState<"copy" | "download" | null>(null);
  const [said, setSaid] = useState("");
  const editorRef = useRef<PhotoEditorHandle>(null);
  const [rootRef, root] = useSize();
  const [stageRef, stage] = useSize();
  const [stickers, setStickers] = useState(getStickerSource);
  useEffect(() => onStickerSource(() => setStickers(getStickerSource())), []);

  const image = useImageEdits(active.localId);
  const video = useVideoEdits(active.localId);
  const { previewUrl: editedPreview } = useMediaEdits(active.localId);
  const isVideo = active.kind === "video" && Boolean(active.previewUrl);
  const isPhoto = active.kind === "image" && Boolean(active.previewUrl);
  // A GIF would lose its animation, so it is sent as it is.
  const editable =
    isPhoto &&
    active.mimeType !== "image/gif" &&
    Boolean(active.width && active.height);
  const history = isVideo ? video : image;
  const source: Size = {
    width: active.width ?? 1,
    height: active.height ?? 1,
  };

  // A newly added file becomes the one shown; a removed one gives way to
  // the one in its place.
  const order = useRef<string[]>([]);
  useEffect(() => {
    const before = order.current;
    const now = files.map((f) => f.localId);
    order.current = now;
    const added = now.filter((id) => !before.includes(id));
    setActiveId((current) => {
      if (added.length > 0) return added.at(-1)!;
      if (current && now.includes(current)) return current;
      const at = current ? before.indexOf(current) : -1;
      return now[Math.min(Math.max(at, 0), now.length - 1)] ?? null;
    });
  }, [files]);

  const showFile = (localId: string) => {
    editorRef.current?.settle();
    setTool(null);
    setActiveId(localId);
  };
  const openTool = (next: Tool | null) => {
    editorRef.current?.settle();
    setTool(next);
  };

  // The rest of the chat can't be reached while this covers it.
  useEffect(() => {
    const slot = rootRef.current?.parentElement;
    const section = slot?.parentElement;
    if (!slot || !section) return;
    const covered = [...section.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        child !== slot &&
        !child.hasAttribute("data-chat-composer") &&
        !child.inert,
    );
    for (const child of covered) child.inert = true;
    return () => {
      for (const child of covered) child.inert = false;
    };
  }, [rootRef]);

  useEffect(() => () => forgetPreviews(), []);

  const undo = () => {
    editorRef.current?.settle();
    history.undo();
    setSaid("Undone");
  };
  const redo = () => {
    editorRef.current?.settle();
    history.redo();
    setSaid("Redone");
  };

  // Escape goes one step out: the text being typed, what is selected, the
  // open tool, then asks before the files go ("Discard unsent message?").
  // Caught before anything else hears it, so it never closes the chat with
  // the files in it; the question's own dialog takes the key from there.
  const keys = useRef({ tool, captionBusy, confirmDiscard, undo, redo });
  keys.current = { tool, captionBusy, confirmDiscard, undo, redo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = keys.current;
      if (now.confirmDiscard || event.defaultPrevented || event.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        if (editorRef.current?.stepOut()) {
          // Typing or a selection ended.
        } else if (now.tool) setTool(null);
        else if (now.captionBusy) return;
        else setConfirmDiscard(true);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" || key === "y") {
        event.preventDefault();
        event.stopPropagation();
        if (key === "y" || event.shiftKey) now.redo();
        else now.undo();
      } else if (key === "d" && editorRef.current?.duplicate()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Back: the open tool first, then to the chat, where the files wait to be
  // sent, as unsent text does. Close and Escape ask to discard them.
  useBackDismiss({
    open: !confirmDiscard,
    onDismiss: () => {
      editorRef.current?.settle();
      onLeave();
    },
  });
  useBackDismiss({ open: tool !== null, onDismiss: () => openTool(null) });

  async function copy() {
    editorRef.current?.settle();
    setBusy("copy");
    try {
      const png = renderEditedPhoto(active.file, source, image.edits, {
        edge: 4096,
        format: "png",
      }).then((result) => result.blob);
      // Made from a promise, so the browser keeps the click's permission.
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": png }),
      ]);
      onNotice("Photo copied");
    } catch {
      onNotice("Couldn’t copy the photo");
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    editorRef.current?.settle();
    setBusy("download");
    try {
      if (editable && hasEdits(image.edits)) {
        // At the picture's own size, whatever the message is sent at.
        const { blob } = await renderEditedPhoto(
          active.file,
          source,
          image.edits,
          { edge: 16_000, format: "keep" },
        );
        saveFile(blob, editedName(active.name, blob.type));
      } else if (isVideo && (video.canUndo || hasVideoChanges(video.edits))) {
        const made = await renderEditedVideo(
          active.file,
          active.name,
          video.edits,
          "hd",
          () => {},
        );
        saveFile(made.file, made.name.replace(/\.mp4$/, "-edited.mp4"));
      } else {
        saveFile(active.file, active.name);
      }
    } catch {
      onNotice("Couldn’t save the file");
    } finally {
      setBusy(null);
    }
  }

  const totalBytes = files.reduce((sum, f) => sum + f.file.size, 0);
  const qualityApplies = files.some(hasQualityChoice);
  const canAdd = files.length < CHAT_MAX_ATTACHMENTS_PER_MESSAGE;
  const narrow = root.width > 0 && root.width < ONE_ROW_WIDTH;
  const low = root.height > 0 && root.height < LOW_HEIGHT;
  // A phone on its side, or with its keyboard up.
  const veryLow = root.height > 0 && root.height < KEYBOARD_HEIGHT;
  const slim = root.width < LOW_ROW_WIDTH;
  const tight = root.width > 0 && root.width < TIGHT_WIDTH;
  const roomValue = useMemo(
    () => ({ low: veryLow, narrow: slim, tight }),
    [veryLow, slim, tight],
  );
  // The top bar's buttons a size smaller on a small phone, so all fit.
  const barRoom = useMemo(
    () => ({ low: false, narrow: tight, tight: false }),
    [tight],
  );
  const panelOpen = tool !== null && tool !== "emoji" && tool !== "sticker";
  const hideFoot = panelOpen && (narrow || low);
  const title =
    files.length > 1
      ? `${files.length} files · ${formatBytes(totalBytes)}`
      : formatBytes(active.file.size);

  const strip = (
    <ThumbStrip
      files={files}
      activeId={active.localId}
      canAdd={canAdd}
      onShow={showFile}
      onRemove={onRemove}
      onReorder={onReorder}
      onAddMore={onAddMore}
    />
  );

  return (
    <ChatIconTheme>
      <div
        ref={rootRef}
        className="pointer-events-auto absolute inset-0 flex flex-col bg-(--chat-panel)"
        role="region"
        aria-label="Files to send"
      >
        <EditorRoom.Provider value={barRoom}>
          <EditorToolbar
            compact={tight}
            narrow={narrow && !(veryLow && root.width >= LOW_ROW_WIDTH)}
            oneRow={veryLow && root.width >= LOW_ROW_WIDTH}
            tool={tool}
            editable={editable}
            stickers={stickers !== null}
            hasHistory={editable || isVideo}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            quality={qualityApplies ? quality : null}
            canCopy={editable && canCopyImages()}
            busy={busy}
            title={title}
            onClose={() => setConfirmDiscard(true)}
            onUndo={undo}
            onRedo={redo}
            onTool={openTool}
            onQuality={() =>
              onQualityChange(quality === "hd" ? "standard" : "hd")
            }
            onCopy={() => void copy()}
            onDownload={() => void download()}
            onNear={() => {
              if (editable) {
                void loadPreview(active.localId, active.file, source).catch(
                  () => {},
                );
              }
            }}
          />
        </EditorRoom.Provider>

        {editable ? (
          <EditorRoom.Provider value={roomValue}>
            <PhotoEditor
              key={active.localId}
              ref={editorRef}
              file={active}
              source={source}
              edits={image.edits}
              editedPreview={editedPreview}
              tool={tool}
              stickerSource={stickers}
              narrow={narrow}
              onTool={setTool}
              onCommit={image.commit}
              onSeal={image.seal}
              onDrop={image.drop}
              onNotice={onNotice}
            />
          </EditorRoom.Provider>
        ) : (
          <div
            ref={stageRef}
            className={cn(
              "flex min-h-0 flex-1 items-center justify-center px-4 py-3",
              !narrow && "px-8",
            )}
          >
            {isPhoto ? (
              <img
                src={active.previewUrl!}
                alt={active.name}
                className="max-h-full max-w-full rounded-lg object-contain shadow-[0_8px_30px_rgb(0_0_0/0.25)]"
                style={{ maxHeight: stage.height || undefined }}
              />
            ) : isVideo ? (
              <VideoStage
                key={active.localId}
                file={active}
                edits={video.edits}
                onCommit={video.commit}
                onSeal={video.seal}
              />
            ) : isPdf(active) ? (
              // WhatsApp shows a PDF's first page before it is sent.
              <LocalPdfPreview
                key={active.localId}
                file={active.file}
                fallback={<DocumentCard file={active} />}
              />
            ) : (
              <DocumentCard file={active} />
            )}
          </div>
        )}

        {/* Hidden, not removed: the caption keeps its text and place. */}
        <div
          className={cn("shrink-0", hideFoot && "hidden")}
          data-testid="media-send-foot"
        >
          <div
            className={cn(
              "mx-auto flex w-full items-end gap-2 px-3 pt-1",
              veryLow
                ? "pb-[max(0.375rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-1.5"
                : "max-w-3xl pb-2",
            )}
          >
            {veryLow && !slim ? (
              <div className="flex max-w-2/5 min-w-0">{strip}</div>
            ) : null}
            <div className={cn("min-w-0 flex-1", veryLow && "self-center")}>
              {caption}
            </div>
            {veryLow ? <div className="self-center">{sendButton}</div> : null}
          </div>
          {veryLow ? null : (
            <div className="flex items-center gap-2 border-t border-solid border-(--chat-line) px-3 pt-1.5 pb-[max(0.375rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-1.5">
              {strip}
              {sendButton}
            </div>
          )}
        </div>

        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
        {confirmDiscard ? (
          <DiscardFilesDialog
            count={files.length}
            onDiscard={() => {
              setConfirmDiscard(false);
              onClear();
            }}
            onClose={() => setConfirmDiscard(false)}
          />
        ) : null}
      </div>
    </ChatIconTheme>
  );
}

function hasVideoChanges(edits: {
  start: number | null;
  end: number | null;
  muted: boolean;
}): boolean {
  return edits.start !== null || edits.end !== null || edits.muted;
}

/** A file the screen can't draw: its kind, name and size on a card. */
function DocumentCard({ file: active }: { file: OutgoingFile }) {
  return (
    <div className="flex w-72 max-w-full flex-col items-center gap-3 rounded-2xl bg-(--chat-in) px-6 py-10 text-center shadow-[0_8px_30px_rgb(0_0_0/0.18)]">
      <span className="flex size-16 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent-ink)">
        {active.kind === "audio" ? (
          <MusicNotes size={32} />
        ) : (
          <FileText size={32} />
        )}
      </span>
      <span className="line-clamp-2 text-[0.95rem] font-medium break-all text-(--text)">
        {active.name}
      </span>
      <span className="text-[0.8rem] text-(--muted)">
        {formatBytes(active.file.size)} ·{" "}
        {(active.name.split(".").pop() ?? "file").toUpperCase()}
      </span>
      <span className="text-[0.78rem] text-(--muted)">
        No preview available
      </span>
    </div>
  );
}

function isPdf(file: OutgoingFile): boolean {
  return file.mimeType === "application/pdf" || /\.pdf$/i.test(file.name);
}
