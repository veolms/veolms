import {
  addLayer,
  cropRect,
  hasEdits,
  isBoxLayer,
  moveBox,
  raiseLayer,
  removeLayers,
  replaceLayer,
  type BlurLayer,
  type BoxLayer,
  type ImageEdits,
  type Layer,
  type ShapeLayer,
  type Size,
  type TextLayer,
} from "@veolms/image-editor";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { cn } from "../../lib/utils";
import type { OutgoingFile } from "../../services/chat";
import { EmojiPanel } from "../EmojiPanel";
import { AdjustPanel } from "./AdjustPanel";
import { CropPanel, ratioOf, type CropRatioId } from "./CropPanel";
import { CropStage } from "./CropStage";
import {
  DEFAULT_SETTINGS,
  layerId,
  newBlur,
  newEmoji,
  newShape,
  newSticker,
  newText,
  sizeIndex,
  toolOf,
  type Tool,
  type ToolSettings,
} from "./editorTools";
import { EditorStage, fitPicture } from "./EditorStage";
import {
  BlurPanel,
  DrawPanel,
  PlacedPanel,
  ShapePanel,
  TextPanel,
  type LayerActions,
} from "./LayerPanels";
import { fitText } from "./layerBitmaps";
import { usePreview } from "./previewImage";
import { StickerPanel } from "./StickerPanel";
import type { StickerSource } from "./stickerSource";

export interface PhotoEditorHandle {
  /** Ends what is under way (text being typed), keeping it. */
  settle: () => void;
  /** Ends the text, else the selection; false when there was neither. */
  stepOut: () => boolean;
  /** A copy of what is selected; false when nothing is. */
  duplicate: () => boolean;
}

/** The tool's last settings, kept while the page is open. */
let rememberedSettings: ToolSettings = DEFAULT_SETTINGS;

/** One photo being edited: the picture and the open tool's panel. */
export const PhotoEditor = forwardRef<
  PhotoEditorHandle,
  {
    file: OutgoingFile;
    source: Size;
    edits: ImageEdits;
    /** The small picture of the result, shown until the real one is ready. */
    editedPreview: string | null;
    tool: Tool | null;
    stickerSource: StickerSource | null;
    narrow: boolean;
    onTool: (tool: Tool | null) => void;
    onCommit: (edits: ImageEdits, mergeKey?: string | null) => void;
    onSeal: () => void;
    /** Takes the last step back as if it had never been. */
    onDrop: () => void;
    onNotice: (message: string) => void;
  }
>(function PhotoEditor(
  {
    file,
    source,
    edits,
    editedPreview,
    tool,
    stickerSource,
    narrow,
    onTool,
    onCommit,
    onSeal,
    onDrop,
    onNotice,
  },
  ref,
) {
  const [settings, setSettingsState] = useState(rememberedSettings);
  const setSettings = (change: Partial<ToolSettings>) =>
    setSettingsState((now) => {
      rememberedSettings = { ...now, ...change };
      return rememberedSettings;
    });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [typingId, setTypingId] = useState<string | null>(null);
  const [ratio, setRatio] = useState<CropRatioId>("free");

  const selected =
    edits.layers.find(
      (layer): layer is BoxLayer =>
        layer.id === selectedId && isBoxLayer(layer),
    ) ?? null;
  const typing =
    edits.layers.find(
      (layer): layer is TextLayer =>
        layer.id === typingId && layer.kind === "text",
    ) ?? null;

  const edited = hasEdits(edits);
  const wanted = edited || tool !== null || selectedId !== null;
  const { preview, failed } = usePreview(
    file.localId,
    file.file,
    source,
    wanted,
  );
  useEffect(() => {
    if (!failed) return;
    onTool(null);
    onNotice("This photo can’t be edited here.");
  }, [failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // The room for the picture.
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Size | null>(null);
  useEffect(() => {
    const element = areaRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setArea({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const settle = useCallback(() => {
    if (!typingId) return;
    setTypingId(null);
    const layer = edits.layers.find((item) => item.id === typingId);
    if (!layer || layer.kind !== "text") return;
    if (layer.text.trim() === "") {
      // Nothing was typed: as if it had not been added.
      setSelectedId(null);
      onDrop();
    } else {
      setSelectedId(layer.id);
      onSeal();
    }
  }, [edits.layers, onDrop, onSeal, typingId]);

  const actionsFor = (layer: BoxLayer): LayerActions => ({
    onDelete: () => {
      setSelectedId(null);
      onCommit(removeLayers(edits, new Set([layer.id])));
    },
    onRaise: () => onCommit(raiseLayer(edits, layer.id)),
    onDuplicate: () => {
      const away = cropRect(source, edits.frame).width * 0.04;
      const copy = { ...moveBox(layer, away, away), id: layerId() };
      onCommit(addLayer(edits, copy));
      setSelectedId(copy.id);
    },
  });

  useImperativeHandle(ref, () => ({
    settle,
    stepOut: () => {
      if (typingId) {
        settle();
        return true;
      }
      if (selectedId) {
        setSelectedId(null);
        return true;
      }
      return false;
    },
    duplicate: () => {
      if (!selected) return false;
      actionsFor(selected).onDuplicate();
      return true;
    },
  }));

  function typeText(layer: TextLayer) {
    if (!edits.layers.some((item) => item.id === layer.id)) {
      onCommit(addLayer(edits, layer), `text:${layer.id}`);
    }
    setSelectedId(null);
    setTypingId(layer.id);
  }

  // Opening a tool starts what it is for; another tool ends the last one's.
  const opened = useRef<Tool | null>(null);
  useEffect(() => {
    if (opened.current === tool) return;
    opened.current = tool;
    if (selected && toolOf(selected) === tool) return;
    setSelectedId(null);
    if (tool === "text") {
      typeText(newText(source, edits, settings, null));
    } else if (tool === "blur") {
      const first = edits.layers.findLast((layer) => layer.kind === "blur");
      if (first) setSelectedId(first.id);
      else {
        const layer = newBlur(source, edits, settings);
        onCommit(addLayer(edits, layer));
        setSelectedId(layer.id);
      }
    }
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  function select(layer: Layer | null) {
    settle();
    setSelectedId(layer?.id ?? null);
    if (!layer) return;
    const wants = toolOf(layer);
    if (wants !== tool && (wants !== null || tool !== null)) {
      opened.current = wants;
      onTool(wants);
    }
  }

  /** Changes what is selected, and what the tool puts on next. */
  function changeText(
    change: Partial<TextLayer>,
    mergeKey: string | null = null,
  ) {
    const layer = typing ?? (selected?.kind === "text" ? selected : null);
    setSettings(
      pick(change, ["font", "align", "color", "background", "opacity"]),
    );
    if (!layer) return;
    onCommit(
      replaceLayer(edits, fitText({ ...layer, ...change })),
      typing ? `text:${layer.id}` : mergeKey && `${mergeKey}:${layer.id}`,
    );
  }
  function changeShape(
    change: Partial<ShapeLayer>,
    mergeKey: string | null = null,
  ) {
    setSettings({
      ...pick(change, ["color", "filled", "opacity"]),
      ...(change.size === undefined
        ? {}
        : { size: sizeIndex(source, change.size) }),
    });
    if (selected?.kind !== "shape") return;
    onCommit(
      replaceLayer(edits, { ...selected, ...change }),
      mergeKey && `${mergeKey}:${selected.id}`,
    );
  }
  function changeBlur(
    change: Partial<BlurLayer>,
    mergeKey: string | null = null,
  ) {
    setSettings({
      ...(change.effect ? { blurEffect: change.effect } : {}),
      ...(change.region ? { blurRegion: change.region } : {}),
      ...(change.strength === undefined
        ? {}
        : { blurStrength: change.strength }),
    });
    if (selected?.kind !== "blur") return;
    onCommit(
      replaceLayer(edits, { ...selected, ...change }),
      mergeKey && `${mergeKey}:${selected.id}`,
    );
  }

  function put(layer: BoxLayer) {
    onCommit(addLayer(edits, layer));
    opened.current = null;
    onTool(null);
    setSelectedId(layer.id);
  }

  const layerActions = selected ? actionsFor(selected) : null;
  const crop = cropRect(source, edits.frame);
  const fit = area ? fitPicture(crop, area) : 0;
  const ready = preview !== null && area !== null && area.height > 8;
  const floating = tool === "emoji" || tool === "sticker";

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            "flex min-h-0 flex-1 items-center justify-center",
            narrow ? "px-3 py-2" : "px-8 py-3",
          )}
          // Beside the picture: the panel closes, the selection ends.
          onPointerDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (floating) onTool(null);
            else select(null);
          }}
        >
          <div
            ref={areaRef}
            className="flex size-full min-h-0 items-center justify-center"
            onPointerDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (floating) onTool(null);
              else select(null);
            }}
          >
            {!wanted || !ready ? (
              <img
                src={(edited ? editedPreview : null) ?? file.previewUrl!}
                alt={file.name}
                draggable={false}
                className="rounded-lg shadow-[0_8px_30px_rgb(0_0_0/0.25)]"
                style={
                  area
                    ? { width: crop.width * fit, height: crop.height * fit }
                    : { maxWidth: "100%", maxHeight: "100%" }
                }
              />
            ) : tool === "crop" ? (
              <CropStage
                source={source}
                edits={edits}
                preview={preview}
                area={area}
                aspect={ratioOf(ratio, source, edits.frame)}
                onCommit={onCommit}
                onSeal={onSeal}
              />
            ) : (
              <EditorStage
                source={source}
                edits={edits}
                preview={preview}
                area={area}
                tool={tool}
                settings={settings}
                selectedId={selectedId}
                typing={typing}
                label={file.name}
                onSelect={select}
                onTyping={(layer) => {
                  if (!layer) settle();
                  else typeText(layer);
                }}
                onTypeText={(layer) =>
                  onCommit(replaceLayer(edits, layer), `text:${layer.id}`)
                }
                onCommit={onCommit}
                onSeal={onSeal}
              />
            )}
          </div>
        </div>
        {floating ? (
          <div
            className={cn(
              "absolute z-20",
              narrow
                ? "inset-x-2 top-1"
                : "top-1 right-1/2 w-92 translate-x-1/2",
            )}
          >
            {tool === "emoji" ? (
              <EmojiPanel
                height="min(360px, 46cqh)"
                onPick={(emoji) => put(newEmoji(source, edits, emoji))}
              />
            ) : stickerSource ? (
              <StickerPanel
                source={stickerSource}
                height="min(400px, 52cqh)"
                onPick={(sticker) => put(newSticker(source, edits, sticker))}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {tool === "crop" ? (
        <CropPanel
          source={source}
          edits={edits}
          ratio={ratio}
          onRatio={setRatio}
          onCommit={onCommit}
          onSeal={onSeal}
        />
      ) : tool === "adjust" ? (
        <AdjustPanel
          edits={edits}
          preview={preview}
          onCommit={onCommit}
          onSeal={onSeal}
        />
      ) : tool === "draw" ? (
        <DrawPanel settings={settings} onSettings={setSettings} />
      ) : tool === "text" ? (
        <TextPanel
          settings={settings}
          layer={typing ?? (selected?.kind === "text" ? selected : null)}
          onLayer={changeText}
          onSeal={typing ? () => {} : onSeal}
          actions={typing ? null : layerActions}
          onAdd={() => typeText(newText(source, edits, settings, null))}
        />
      ) : tool === "shape" ? (
        <ShapePanel
          source={source}
          settings={settings}
          layer={selected?.kind === "shape" ? selected : null}
          onLayer={changeShape}
          onSeal={onSeal}
          actions={selected?.kind === "shape" ? layerActions : null}
          onAdd={(shape) => {
            setSettings({ shape });
            const layer = newShape(source, edits, settings, shape);
            onCommit(addLayer(edits, layer));
            setSelectedId(layer.id);
          }}
        />
      ) : tool === "blur" ? (
        <BlurPanel
          settings={settings}
          layer={selected?.kind === "blur" ? selected : null}
          onLayer={changeBlur}
          onSeal={onSeal}
          actions={selected?.kind === "blur" ? layerActions : null}
          onAdd={() => {
            const layer = newBlur(source, edits, settings);
            onCommit(addLayer(edits, layer));
            setSelectedId(layer.id);
          }}
        />
      ) : selected && layerActions ? (
        <PlacedPanel
          layer={selected}
          onLayer={(change, mergeKey) =>
            onCommit(
              replaceLayer(edits, { ...selected, ...change }),
              mergeKey && `${mergeKey}:${selected.id}`,
            )
          }
          onSeal={onSeal}
          actions={layerActions}
        />
      ) : null}
    </>
  );
});

/** The named parts of a change, as settings. */
function pick<T extends object, K extends keyof T>(
  from: Partial<T>,
  keys: readonly K[],
): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    const value = from[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}
