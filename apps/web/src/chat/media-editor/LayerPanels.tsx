/** The panels of what is put on a picture: lines, text, shapes, blurs. */
import { ArrowUpRightIcon as ArrowUpRight } from "@phosphor-icons/react/ArrowUpRight";
import { ChatTeardropIcon as ChatTeardrop } from "@phosphor-icons/react/ChatTeardrop";
import { CheckerboardIcon as Checkerboard } from "@phosphor-icons/react/Checkerboard";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CopySimpleIcon as CopySimple } from "@phosphor-icons/react/CopySimple";
import { DropHalfIcon as DropHalf } from "@phosphor-icons/react/DropHalf";
import { EraserIcon as Eraser } from "@phosphor-icons/react/Eraser";
import { HeartIcon as Heart } from "@phosphor-icons/react/Heart";
import { HighlighterIcon as Highlighter } from "@phosphor-icons/react/Highlighter";
import { LineSegmentIcon as LineSegment } from "@phosphor-icons/react/LineSegment";
import { PaintBucketIcon as PaintBucket } from "@phosphor-icons/react/PaintBucket";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { RectangleIcon as Rectangle } from "@phosphor-icons/react/Rectangle";
import { SquareIcon as Square } from "@phosphor-icons/react/Square";
import { StackSimpleIcon as StackSimple } from "@phosphor-icons/react/StackSimple";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { TextAlignCenterIcon as TextAlignCenter } from "@phosphor-icons/react/TextAlignCenter";
import { TextAlignLeftIcon as TextAlignLeft } from "@phosphor-icons/react/TextAlignLeft";
import { TextAlignRightIcon as TextAlignRight } from "@phosphor-icons/react/TextAlignRight";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { TriangleIcon as Triangle } from "@phosphor-icons/react/Triangle";
import {
  FONT_FAMILIES,
  FONT_WEIGHTS,
  isLineShape,
  SHAPE_KINDS,
  TEXT_FONTS,
  type BlurEffect,
  type BlurLayer,
  type BoxLayer,
  type ShapeKind,
  type ShapeLayer,
  type Size,
  type TextBackground,
  type TextFont,
  type TextLayer,
} from "@veolms/image-editor";
import { useContext, type ComponentType } from "react";

import { cn } from "../../lib/utils";
import {
  ColourRow,
  EditorRoom,
  Panel,
  useButtonSize,
  PanelDivider,
  PanelGroup,
  PanelRow,
  PanelSlider,
  SizeButtons,
  ToolButton,
} from "./controls";
import {
  lineSize,
  shapeName,
  sizeIndex,
  type ToolSettings,
} from "./editorTools";

type IconType = ComponentType<{ size?: number; weight?: "fill" | "regular" }>;

const percent = (value: number) => `${value}%`;

interface PanelProps {
  settings: ToolSettings;
  onSettings: (change: Partial<ToolSettings>) => void;
}

interface LayerProps<L> {
  layer: L | null;
  /** Changes what is selected (and what is put on next). */
  onLayer: (change: Partial<L>, mergeKey?: string | null) => void;
  onSeal: () => void;
}

export interface LayerActions {
  onDelete: () => void;
  onDuplicate: () => void;
  onRaise: () => void;
}

function LayerButtons({ onDelete, onDuplicate, onRaise }: LayerActions) {
  return (
    <>
      <ToolButton label="Duplicate" shortcut="Mod+D" onClick={onDuplicate}>
        <CopySimple size={20} />
      </ToolButton>
      <ToolButton label="Bring to front" onClick={onRaise}>
        <StackSimple size={20} />
      </ToolButton>
      <ToolButton label="Delete" shortcut="Delete" onClick={onDelete}>
        <Trash size={20} />
      </ToolButton>
    </>
  );
}

/** How solid it is, with what can be done to the one selected beside it. */
function OpacityRow({
  value,
  onChange,
  onEnd,
  actions = null,
}: {
  /** 0 to 1. */
  value: number;
  onChange: (value: number) => void;
  onEnd: () => void;
  actions?: LayerActions | null;
}) {
  const { low, narrow } = useContext(EditorRoom);
  // With a phone's keyboard up the picture needs this row.
  if (low && narrow && !actions) return null;
  return (
    <div className="flex w-full max-w-xl items-center justify-center gap-1">
      <PanelSlider
        label="Opacity"
        min={10}
        max={100}
        rest={100}
        value={Math.round(value * 100)}
        format={percent}
        onChange={(next) => onChange(next / 100)}
        onEnd={onEnd}
      />
      {actions ? <LayerButtons {...actions} /> : null}
    </div>
  );
}

export function DrawPanel({ settings, onSettings }: PanelProps) {
  const erasing = settings.drawTool === "eraser";
  return (
    <Panel label="Draw">
      <PanelRow>
        <PanelGroup>
          <ToolButton
            label="Pen"
            pressed={settings.drawTool === "pen"}
            onClick={() => onSettings({ drawTool: "pen" })}
          >
            <PencilSimple size={20} />
          </ToolButton>
          <ToolButton
            label="Highlighter"
            pressed={settings.drawTool === "marker"}
            onClick={() => onSettings({ drawTool: "marker" })}
          >
            <Highlighter size={20} />
          </ToolButton>
          <ToolButton
            label="Eraser"
            pressed={erasing}
            onClick={() => onSettings({ drawTool: "eraser" })}
          >
            <Eraser size={20} />
          </ToolButton>
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          <SizeButtons
            value={settings.size}
            onChange={(size) => onSettings({ size })}
          />
        </PanelGroup>
      </PanelRow>
      {erasing ? (
        <p className="m-0 text-[0.82rem] text-(--muted)">
          Drag over a line to remove it.
        </p>
      ) : (
        <>
          <ColourRow
            value={settings.color}
            onChange={(color) => onSettings({ color })}
          />
          <OpacityRow
            value={settings.opacity}
            onChange={(opacity) => onSettings({ opacity })}
            onEnd={() => {}}
          />
        </>
      )}
    </Panel>
  );
}

const FONT_NAMES: Record<TextFont, string> = {
  sans: "Simple",
  serif: "Serif",
  mono: "Typewriter",
  hand: "Handwriting",
  poster: "Poster",
};

const BACKGROUNDS: readonly { id: TextBackground; label: string }[] = [
  { id: "none", label: "No background" },
  { id: "solid", label: "Solid background" },
  { id: "soft", label: "See-through background" },
];

const ALIGNS = [
  { id: "left", label: "Align left", Icon: TextAlignLeft },
  { id: "center", label: "Align centre", Icon: TextAlignCenter },
  { id: "right", label: "Align right", Icon: TextAlignRight },
] as const;

export function TextPanel({
  settings,
  layer,
  onLayer,
  onSeal,
  actions,
  onAdd,
}: Pick<PanelProps, "settings"> &
  LayerProps<TextLayer> & {
    /** Null while the text is being typed. */
    actions: LayerActions | null;
    onAdd: () => void;
  }) {
  const now = layer ?? settings;
  const size = useButtonSize();
  return (
    <Panel label="Text">
      <PanelRow>
        <PanelGroup>
          {TEXT_FONTS.map((font) => (
            <button
              key={font}
              type="button"
              aria-label={`${FONT_NAMES[font]} font`}
              title={FONT_NAMES[font]}
              aria-pressed={now.font === font}
              // The text being typed keeps the caret.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onLayer({ font })}
              style={{
                fontFamily: FONT_FAMILIES[font],
                fontWeight: FONT_WEIGHTS[font],
              }}
              className={cn(
                "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[1.05rem]",
                size || "size-10",
                " text-(--muted) hover:bg-(--chat-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)",
                now.font === font &&
                  "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-(--accent-ink)",
              )}
            >
              Aa
            </button>
          ))}
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          {ALIGNS.map(({ id, label, Icon }) => (
            <ToolButton
              key={id}
              label={label}
              pressed={now.align === id}
              onClick={() => onLayer({ align: id })}
            >
              <Icon size={20} />
            </ToolButton>
          ))}
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          {BACKGROUNDS.map(({ id, label }) => (
            <ToolButton
              key={id}
              label={label}
              pressed={now.background === id}
              onClick={() => onLayer({ background: id })}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex h-5 items-center rounded-[5px] border-[1.5px] border-solid px-1 text-[0.72rem] leading-none font-bold",
                  id === "none" && "border-dashed border-current",
                  id === "solid" && "border-transparent bg-current",
                  id === "soft" &&
                    "border-transparent bg-[color-mix(in_srgb,currentColor_30%,transparent)]",
                )}
              >
                <span className={id === "solid" ? "text-(--chat-bg)" : ""}>
                  A
                </span>
              </span>
            </ToolButton>
          ))}
          {layer ? null : (
            <ToolButton label="Add text" onClick={onAdd}>
              <Plus size={20} />
            </ToolButton>
          )}
        </PanelGroup>
      </PanelRow>
      <ColourRow
        value={now.color}
        onChange={(color) => onLayer({ color }, "color")}
        onEnd={onSeal}
      />
      <OpacityRow
        value={now.opacity}
        onChange={(opacity) => onLayer({ opacity }, "opacity")}
        onEnd={onSeal}
        actions={actions}
      />
    </Panel>
  );
}

const SHAPE_ICONS: Record<ShapeKind, { Icon: IconType; flip?: boolean }> = {
  arrow: { Icon: ArrowUpRight },
  line: { Icon: LineSegment },
  rectangle: { Icon: Rectangle },
  rounded: { Icon: Square },
  ellipse: { Icon: Circle },
  triangle: { Icon: Triangle },
  star: { Icon: Star },
  heart: { Icon: Heart },
  bubble: { Icon: ChatTeardrop },
};

export function ShapePanel({
  source,
  settings,
  layer,
  onLayer,
  onSeal,
  actions,
  onAdd,
}: Pick<PanelProps, "settings"> &
  LayerProps<ShapeLayer> & {
    source: Size;
    actions: LayerActions | null;
    onAdd: (shape: ShapeKind) => void;
  }) {
  const now = layer ?? settings;
  const line = isLineShape(layer ? layer.shape : settings.shape);
  return (
    <Panel label="Shapes">
      <PanelRow>
        <PanelGroup>
          {SHAPE_KINDS.map((shape) => {
            const { Icon } = SHAPE_ICONS[shape];
            return (
              <ToolButton
                key={shape}
                label={shapeName(shape)}
                pressed={
                  layer ? layer.shape === shape : settings.shape === shape
                }
                onClick={() => onAdd(shape)}
              >
                <Icon size={20} />
              </ToolButton>
            );
          })}
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          <ToolButton
            label="Filled"
            pressed={now.filled && !line}
            disabled={line}
            onClick={() => onLayer({ filled: !now.filled })}
          >
            <PaintBucket size={20} />
          </ToolButton>
          <PanelDivider />
          <SizeButtons
            value={layer ? sizeIndex(source, layer.size) : settings.size}
            onChange={(size) =>
              onLayer({
                size: lineSize(source, size),
                ...(layer && isLineShape(layer.shape)
                  ? { height: lineSize(source, size) * 3 }
                  : {}),
              })
            }
          />
        </PanelGroup>
      </PanelRow>
      <ColourRow
        value={now.color}
        onChange={(color) => onLayer({ color }, "color")}
        onEnd={onSeal}
      />
      <OpacityRow
        value={now.opacity}
        onChange={(opacity) => onLayer({ opacity }, "opacity")}
        onEnd={onSeal}
        actions={actions}
      />
    </Panel>
  );
}

const BLUR_NAMES: Record<BlurEffect, { label: string; Icon: IconType }> = {
  blur: { label: "Blur", Icon: DropHalf },
  pixelate: { label: "Pixelate", Icon: Checkerboard },
  cover: { label: "Cover", Icon: SolidSquare },
};

function SolidSquare({ size = 20 }: { size?: number }) {
  return <Square size={size} weight="fill" />;
}

export function BlurPanel({
  settings,
  layer,
  onLayer,
  onSeal,
  actions,
  onAdd,
}: Pick<PanelProps, "settings"> &
  LayerProps<BlurLayer> & {
    actions: LayerActions | null;
    onAdd: () => void;
  }) {
  const effect = layer?.effect ?? settings.blurEffect;
  const region = layer?.region ?? settings.blurRegion;
  const strength = layer?.strength ?? settings.blurStrength;
  return (
    <Panel label="Blur">
      <PanelRow>
        <PanelGroup>
          {(Object.keys(BLUR_NAMES) as BlurEffect[]).map((id) => {
            const { label, Icon } = BLUR_NAMES[id];
            return (
              <ToolButton
                key={id}
                label={label}
                pressed={effect === id}
                onClick={() => onLayer({ effect: id })}
              >
                <Icon size={20} />
              </ToolButton>
            );
          })}
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          <ToolButton
            label="Rectangle"
            pressed={region === "rectangle"}
            onClick={() => onLayer({ region: "rectangle" })}
          >
            <Rectangle size={20} />
          </ToolButton>
          <ToolButton
            label="Circle"
            pressed={region === "ellipse"}
            onClick={() => onLayer({ region: "ellipse" })}
          >
            <Circle size={20} />
          </ToolButton>
        </PanelGroup>
        <PanelDivider />
        <PanelGroup>
          <ToolButton label="Add another area" onClick={onAdd}>
            <Plus size={20} />
          </ToolButton>
          {actions ? <LayerButtons {...actions} /> : null}
        </PanelGroup>
      </PanelRow>
      {effect === "cover" ? (
        <p className="m-0 text-[0.82rem] text-(--muted)">
          What is under it is gone from the picture that is sent.
        </p>
      ) : (
        <PanelSlider
          label="Strength"
          value={strength}
          rest={50}
          format={percent}
          onChange={(value) => onLayer({ strength: value }, "strength")}
          onEnd={onSeal}
        />
      )}
    </Panel>
  );
}

/** An emoji or a sticker: no settings of its own but these. */
export function PlacedPanel({
  layer,
  onLayer,
  onSeal,
  actions,
}: {
  layer: BoxLayer;
  onLayer: (
    change: Partial<Pick<BoxLayer, "opacity">>,
    mergeKey?: string | null,
  ) => void;
  onSeal: () => void;
  actions: LayerActions;
}) {
  return (
    <Panel label={layer.kind === "emoji" ? "Emoji" : "Sticker"}>
      <OpacityRow
        value={layer.opacity}
        onChange={(opacity) => onLayer({ opacity }, "opacity")}
        onEnd={onSeal}
        actions={actions}
      />
    </Panel>
  );
}
