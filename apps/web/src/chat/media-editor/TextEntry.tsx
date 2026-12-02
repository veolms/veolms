import {
  FONT_FAMILIES,
  FONT_WEIGHTS,
  LINE_HEIGHT,
  readableOn,
  textPadding,
  type Point,
  type TextLayer,
} from "@veolms/image-editor";
import { useEffect, useRef } from "react";

/** iPhones zoom the page into a smaller text box. */
const MIN_FONT = 16;

/** Text being typed on the picture, where and how it will be drawn. */
export function TextEntry({
  layer,
  centre,
  angle,
  scale,
  onChange,
  onDone,
}: {
  layer: TextLayer;
  centre: Point;
  angle: number;
  /** CSS pixels to a pixel of the picture. */
  scale: number;
  onChange: (text: string) => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  const shownSize = layer.size * scale;
  // Typed at no less than 16 px and scaled back to its size.
  const zoom = Math.max(1, MIN_FONT / shownSize);
  const size = shownSize * zoom;
  const padding = textPadding(layer.background, size);
  const solid = layer.background === "solid";
  const ink = solid ? readableOn(layer.color) : layer.color;
  // A little wider than its lines, so the browser breaks them where the
  // drawing does.
  const width = Math.max(
    layer.width * scale * zoom + size * 0.12,
    layer.text ? 0 : Math.min(size * 6, layer.wrap * scale * zoom),
  );
  const height = layer.height * scale * zoom;
  return (
    <textarea
      ref={ref}
      value={layer.text}
      aria-label="Text on the picture"
      placeholder="Add text"
      maxLength={500}
      spellCheck
      onPointerDown={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && (event.ctrlKey || event.metaKey))
        ) {
          event.preventDefault();
          event.stopPropagation();
          onDone();
        }
      }}
      className="absolute top-0 left-0 resize-none overflow-hidden border-0 bg-transparent p-0 wrap-anywhere whitespace-pre-wrap outline-2 outline-offset-2 outline-dashed outline-white/70 placeholder:text-current placeholder:opacity-50"
      style={{
        width,
        height,
        padding: `${padding.y}px ${padding.x}px`,
        transform: `translate(${centre.x - width / 2}px, ${centre.y - height / 2}px) rotate(${angle}rad) scale(${1 / zoom})`,
        fontFamily: FONT_FAMILIES[layer.font],
        fontWeight: FONT_WEIGHTS[layer.font],
        fontSize: size,
        lineHeight: LINE_HEIGHT,
        textAlign: layer.align,
        color: ink,
        caretColor: ink,
        opacity: layer.opacity,
        borderRadius: size * 0.32,
        textShadow:
          layer.background === "none" ? "0 0 2px rgb(0 0 0 / 0.25)" : undefined,
        background: solid
          ? layer.color
          : layer.background === "soft"
            ? `color-mix(in srgb, ${readableOn(layer.color)} 55%, transparent)`
            : undefined,
      }}
    />
  );
}
