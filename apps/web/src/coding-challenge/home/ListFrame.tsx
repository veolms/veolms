import { useEffect, useRef, type ReactNode, type Ref } from "react";
import {
  SplitFrameGutter,
  SplitFramePane,
  useSplitFrameWidth,
} from "../../components/SplitFramePane";
import {
  Drawer,
  DrawerContent,
  type DrawerDismissThen,
} from "../../components/ui/drawer";
import { useSidePanelVariant } from "../../components/useSidePanelVariant";

/**
 * Where the list of problems stands: a pane beside the page, as the course
 * content of a lesson, or a sheet on a small screen.
 */
export function ListFrame({
  sheetOpen,
  asked,
  onSheetClose,
  overRef,
  children,
}: {
  sheetOpen: boolean;
  /** A new value opens a closed pane: one of its parts was asked for. */
  asked: number | undefined;
  onSheetClose: () => void;
  /** An empty layer over the pane, for the video's chapters. */
  overRef: Ref<HTMLDivElement>;
  /** In a sheet, `close` runs what follows once it has gone. */
  children: (sheet: { close: DrawerDismissThen } | null) => ReactNode;
}) {
  const beside = useSidePanelVariant() === "desktop";
  return beside ? (
    <ListPane asked={asked} overRef={overRef}>
      {children(null)}
    </ListPane>
  ) : (
    <ListSheet open={sheetOpen} onClose={onSheetClose}>
      {children}
    </ListSheet>
  );
}

function ListPane({
  asked,
  overRef,
  children,
}: {
  asked: number | undefined;
  overRef: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const {
    paneRef,
    contentRef,
    paneWidth,
    collapsed,
    setCollapsed,
    gutterProps,
  } = useSplitFrameWidth({
    storageKey: "veolms:challenge-list-width",
    closedLabel: "List of problems closed",
  });
  useEffect(() => {
    if (asked) setCollapsed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new request only
  }, [asked]);
  return (
    <SplitFramePane
      aria-label="All problems"
      paneRef={paneRef}
      width={paneWidth}
      slide
      className="challenge flex flex-col"
    >
      <SplitFrameGutter
        aria-label="Resize the list of problems"
        title={
          collapsed
            ? "Open the list of problems · drag or double-click"
            : "Resize the list · double-click to close"
        }
        {...gutterProps}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-[inherit]">
        <div
          ref={contentRef}
          className="flex min-h-0 w-full min-w-75 shrink-0 flex-col"
        >
          {collapsed ? null : children}
        </div>
        {collapsed ? null : (
          <div
            ref={overRef}
            className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-[inherit]"
          />
        )}
      </div>
    </SplitFramePane>
  );
}

export function ListSheet({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: (sheet: { close: DrawerDismissThen }) => ReactNode;
}) {
  const dismissThen = useRef<DrawerDismissThen | null>(null);
  const close: DrawerDismissThen = (then) =>
    dismissThen.current ? dismissThen.current(then) : then();
  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      showSwipeHandle
      dismissThenRef={dismissThen}
    >
      <DrawerContent
        aria-label="All problems"
        className="challenge bg-(--surface) data-[swipe-axis=y]:[--drawer-content-max-height:82dvh]"
      >
        <div className="flex h-[calc(82dvh-1.5rem)] flex-col overflow-hidden">
          {children({ close })}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
