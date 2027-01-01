import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { CodeIcon as CodeGlyph } from "@phosphor-icons/react/Code";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FolderOpenIcon as FolderOpen } from "@phosphor-icons/react/FolderOpen";
import { PencilSimpleLineIcon as PencilSimpleLine } from "@phosphor-icons/react/PencilSimpleLine";
import { useMemo, useState } from "react";
import type { ComponentType, ReactNode, RefObject } from "react";
import type { LessonResource } from "@veolms/contracts";
import type {
  LessonCardActionProps,
  LessonCardMenuItem,
} from "@veolms/web-core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  useDropdownMenuDismissThen,
} from "../components/ui/dropdown-menu";
import { LESSON_CARD_ACTION_CLASS } from "./lessonCardAction";
import { LessonCardPluginButtonItem } from "./LessonCardPluginButtonItem";
import { ResourceRow, toLessonResourceRowItems } from "./LessonResourcesMenu";
import { useLessonResourceDownloads } from "./useLessonResourceDownloads";

/** An action of the menu that opens something of the lesson. */
export interface LessonCardMenuAction {
  /** What the action opens is open right now. */
  active: boolean;
  onOpen(): void;
}

export interface LessonCardActionsMenuProps {
  lessonTitle: string;
  /**
   * "Edit lesson": the lesson's Edit lesson page, for staff who may edit
   * it. Left out (or null) for everyone else.
   */
  editLesson?: { onOpen(): void } | null;
  practice?: LessonCardMenuAction | null;
  resources?: {
    items: readonly LessonResource[];
    courseKey: string;
    lessonNumber: number;
  } | null;
  /** Rows plugins added (see `menuItem` in web-core's contributions). */
  pluginItems?: readonly { id: string; item: LessonCardMenuItem }[];
  /**
   * Buttons plugins draw themselves (`component` without `menuItem`), each
   * put in a row of its own, and the lesson they are drawn for.
   */
  pluginButtons?: {
    components: readonly {
      id: string;
      component: ComponentType<LessonCardActionProps>;
    }[];
    props: LessonCardActionProps;
  } | null;
  /** Where the menu is rendered; the lessons sheet on a phone needs it inside. */
  portalContainer?: RefObject<HTMLElement | null>;
}

const PRACTICE_ICON_CLASS =
  "text-[#3fd1bd] [[data-theme=light]_&]:text-teal-700";
// Blue, and amber on the palettes whose accent is blue: the active card is
// blue there, and a blue icon would barely show on it. Written out in full:
// Tailwind only generates classes it can read whole.
const RESOURCES_ICON_CLASS =
  "text-[#4fa6f6] [[data-theme=light]_&]:text-blue-700 [:is([data-palette=ocean],[data-palette=midnight],[data-palette=brainwave])_&]:text-[#f7bd5c] [[data-theme=light]:is([data-palette=ocean],[data-palette=midnight],[data-palette=brainwave])_&]:text-amber-800";

const TRIGGER_CLASS = `${LESSON_CARD_ACTION_CLASS} bg-[color-mix(in_srgb,var(--text)_10%,var(--canvas))] text-(--text-secondary) hover:bg-[color-mix(in_srgb,var(--text)_16%,var(--canvas))] hover:text-(--text) data-popup-open:not-aria-pressed:bg-[color-mix(in_srgb,var(--text)_20%,var(--canvas))] data-popup-open:not-aria-pressed:text-(--text) aria-pressed:bg-(--accent) aria-pressed:text-(--on-accent,#fff) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)`;

/** Marks the item whose content is open, for assistive tech and the eye. */
const currentProps = (active: boolean) =>
  active
    ? ({
        "aria-current": "true",
        className: "bg-(--hover) font-semibold text-(--text)",
      } as const)
    : {};

function MenuLabel({
  Icon,
  iconClassName,
  children,
}: {
  Icon: ComponentType<{ size?: number; className?: string }>;
  iconClassName?: string;
  children: ReactNode;
}) {
  return (
    <>
      {/* The item's own rule shrinks icons to 16px; these keep the 18px the
          card's old buttons used (`!` beats that rule's specificity). */}
      <Icon
        size={18}
        className={`size-4.5! ${iconClassName ?? ""}`}
        aria-hidden="true"
      />
      <span className="min-w-0 truncate">{children}</span>
    </>
  );
}

/**
 * A row that opens something. It acts once the menu has closed through its
 * history entry, so a navigation it makes is not undone by that Back.
 */
function OpenerItem({
  onOpen,
  active = false,
  Icon,
  iconClassName,
  children,
}: {
  onOpen(): void;
  active?: boolean;
  Icon: ComponentType<{ size?: number; className?: string }>;
  iconClassName?: string;
  children: ReactNode;
}) {
  const dismissThen = useDropdownMenuDismissThen();
  return (
    <DropdownMenuItem
      onClick={() => dismissThen(onOpen)}
      {...currentProps(active)}
    >
      <MenuLabel Icon={Icon} iconClassName={iconClassName}>
        {children}
      </MenuLabel>
    </DropdownMenuItem>
  );
}

/**
 * The "More" button of a lesson card (three vertical dots) and the menu it
 * opens: Edit lesson (staff only), Coding practice, Resources, then what
 * plugins add. Notes and quiz are never in it: the open lesson's card has
 * buttons of its own for them (LessonCardQuickActions).
 * A row is there only when it applies to the lesson; with none, the button
 * is not drawn.
 *
 * Picking a resource leaves the menu open, so its row shows how the
 * download went, a failure included, and can be pressed again. The
 * downloads' state lives here, above the popup, so closing the menu does not
 * lose it: a download goes on and shows when it is reopened.
 *
 * A plugin's own button keeps its state (its progress, a dialog it opened)
 * in itself, so once the menu has been opened with one in it, the menu stays
 * in the page while closed: closing it does not end what the button began.
 */
export function LessonCardActionsMenu({
  lessonTitle,
  editLesson,
  practice,
  resources,
  pluginItems = [],
  pluginButtons,
  portalContainer,
}: LessonCardActionsMenuProps) {
  const [openedOnce, setOpenedOnce] = useState(false);
  // Plugin buttons that drew no words and no icon: their rows are not drawn.
  const [emptyButtons, setEmptyButtons] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const setButtonEmpty = (id: string, empty: boolean) =>
    setEmptyButtons((current) => {
      if (current.has(id) === empty) return current;
      const next = new Set(current);
      if (empty) next.add(id);
      else next.delete(id);
      return next;
    });
  const { statuses, downloadingAll, download, downloadAll } =
    useLessonResourceDownloads({
      courseKey: resources?.courseKey ?? "",
      lessonNumber: resources?.lessonNumber ?? 0,
    });
  const rows = useMemo(
    () => toLessonResourceRowItems(resources?.items ?? []),
    [resources?.items],
  );

  const hasResources = rows.length > 0;
  const buttonRows = (pluginButtons?.components ?? []).filter(
    ({ id }) => !emptyButtons.has(id),
  );
  // A row with no label and no icon says nothing: it is not drawn.
  const shownItems = pluginItems.filter(
    ({ item }) => item.label?.trim() || item.icon,
  );
  const hasLearnerRows = Boolean(
    practice || hasResources || shownItems.length || buttonRows.length,
  );
  const nothingToShow = !editLesson && !hasLearnerRows;
  // Plugin buttons only know they are empty once drawn, so the menu stays in
  // the page (its button put away) while there are some; they may fill in.
  if (nothingToShow && !pluginButtons?.components.length) {
    return null;
  }

  const anyActive = Boolean(practice?.active);
  const downloading =
    downloadingAll || Object.values(statuses).includes("downloading");
  const failedCount = rows.filter(
    (row) =>
      statuses[row.id] === "failed" || statuses[row.id] === "needsInternet",
  ).length;

  const downloadingNames = downloadingAll
    ? "resources"
    : rows
        .filter((row) => statuses[row.id] === "downloading")
        .map((row) => row.name)
        .join(", ");

  return (
    <>
      <span className="sr-only" role="status">
        {downloadingNames ? `Downloading ${downloadingNames}` : ""}
      </span>
      <DropdownMenu
        onOpenChange={(open) => {
          if (!open) return;
          if (!openedOnce) setOpenedOnce(true);
        }}
      >
        <DropdownMenuTrigger
          className={nothingToShow ? "hidden" : TRIGGER_CLASS}
          aria-label={`More for ${lessonTitle}`}
          aria-pressed={anyActive ? true : undefined}
          title="More"
        >
          {downloading ? (
            <CircleNotch
              size={20}
              className="animate-spin"
              aria-hidden="true"
            />
          ) : (
            <DotsThreeVertical size={20} weight="bold" aria-hidden="true" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label={`More for ${lessonTitle}`}
          className="w-max min-w-44"
          portalContainer={portalContainer}
          keepMounted={openedOnce && Boolean(pluginButtons?.components.length)}
        >
          {editLesson ? (
            <>
              <OpenerItem onOpen={editLesson.onOpen} Icon={PencilSimpleLine}>
                Edit lesson
              </OpenerItem>
              {practice ||
              hasResources ||
              shownItems.length ||
              buttonRows.length ? (
                <DropdownMenuSeparator />
              ) : null}
            </>
          ) : null}
          {practice ? (
            <OpenerItem
              onOpen={practice.onOpen}
              active={practice.active}
              Icon={CodeGlyph}
              iconClassName={PRACTICE_ICON_CLASS}
            >
              Coding practice
            </OpenerItem>
          ) : null}
          {hasResources ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <MenuLabel
                  Icon={FolderOpen}
                  iconClassName={RESOURCES_ICON_CLASS}
                >
                  {`Resources (${rows.length})`}
                </MenuLabel>
              </DropdownMenuSubTrigger>
              <DropdownMenuContent
                aria-label={`Resources for ${lessonTitle}`}
                side="right"
                align="start"
                alignOffset={-6}
                sideOffset={4}
                className="w-72"
                portalContainer={portalContainer}
              >
                {rows.length > 1 ? (
                  <DropdownMenuItem
                    closeOnClick={false}
                    disabled={downloadingAll}
                    onClick={() => void downloadAll(rows)}
                  >
                    <MenuLabel Icon={DownloadSimple}>Download all</MenuLabel>
                  </DropdownMenuItem>
                ) : null}
                {rows.map((row) => {
                  const status = statuses[row.id];
                  return (
                    <DropdownMenuItem
                      key={row.id}
                      closeOnClick={false}
                      className="group/resource gap-3 py-1.5"
                      disabled={status === "downloading"}
                      aria-label={`Download ${row.name}`}
                      onClick={() => void download(row)}
                    >
                      <ResourceRow item={row} status={status} />
                    </DropdownMenuItem>
                  );
                })}
                <span className="sr-only" role="status">
                  {failedCount > 0
                    ? `${failedCount} of ${rows.length} resources could not be downloaded.`
                    : ""}
                </span>
              </DropdownMenuContent>
            </DropdownMenuSub>
          ) : null}
          {shownItems.map(({ id, item }) => (
            <OpenerItem key={id} onOpen={item.onSelect} Icon={item.icon}>
              {item.label}
            </OpenerItem>
          ))}
          {pluginButtons
            ? pluginButtons.components.map(({ id, component }) => (
                <LessonCardPluginButtonItem
                  key={id}
                  Action={component}
                  actionProps={pluginButtons.props}
                  onEmptyChange={(empty) => setButtonEmpty(id, empty)}
                />
              ))
            : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
