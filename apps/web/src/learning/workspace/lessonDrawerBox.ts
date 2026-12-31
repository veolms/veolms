import type { LessonDrawerViewportBounds } from "../useLessonDrawerHeroControl";

/**
 * Where the Lessons sheet stands, as CSS properties: written by the sheet's
 * content, and by the tap that opens it before React has rendered.
 */
export function lessonDrawerBoxStyle({
  phone,
  collapsedSnapPoint,
  bounds,
  floatingWidth,
}: {
  phone: boolean;
  collapsedSnapPoint: number;
  bounds: LessonDrawerViewportBounds | null;
  floatingWidth: number;
}): Record<string, string> {
  return {
    ...(phone && collapsedSnapPoint > 1
      ? { "--learning-drawer-collapsed-height": `${collapsedSnapPoint}px` }
      : {}),
    ...(bounds
      ? {
          "--learning-floating-curriculum-left-radius": "12px",
          "--learning-floating-curriculum-radius":
            bounds.borderRadius ?? "18px",
          bottom: `${bounds.bottom ?? 12}px`,
          left: `${bounds.left}px`,
          right: "auto",
          top: `${bounds.top ?? 12}px`,
          width: `${bounds.width}px`,
        }
      : !phone
        ? {
            "--learning-floating-curriculum-left-radius": "12px",
            "--learning-floating-curriculum-radius": "18px",
            bottom: "max(10px, var(--app-safe-area-bottom))",
            left: "auto",
            right: "max(10px, var(--app-inset-right))",
            top: "max(10px, var(--app-inset-top))",
            width: `min(${floatingWidth}px, calc(100dvw - 20px))`,
          }
        : {}),
  };
}
