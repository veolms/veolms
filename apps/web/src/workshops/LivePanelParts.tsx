import type { Icon } from "@phosphor-icons/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { ImageIcon as Image } from "@phosphor-icons/react/Image";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { handleRovingTabKeyDown } from "../accessibility/rovingTabFocus";
import { Button } from "../components/Button";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { ToggleSwitch } from "../components/ToggleSwitch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useDropdownMenuDismissThen,
} from "../components/ui/dropdown-menu";
import { getApiError } from "../lib/api-error";
import { StudentAvatar } from "../students/StudentAvatar";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import { CoverFileError, uploadCover, type CoverValue } from "./coverUpload";
import { LivePicture, type LivePictureProps } from "./LivePicture";

/** What the panel of a meeting and of a workshop are both made of. */

export const panelButtonClasses =
  "h-11! min-w-0 flex-1 rounded-xl! px-2.5! text-sm! font-semibold! whitespace-nowrap [&_svg]:shrink-0";
export const fieldLabelClasses = "text-[0.8125rem] font-medium text-(--text)";
export const panelLineClasses =
  "border-solid border-[color-mix(in_srgb,var(--text)_8%,transparent)]";
/** A group of rows, a step off the panel. */
export const panelCardClasses =
  "overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_4%,var(--surface))]";

/** What was just done, and its Undo where everything really comes back. */
export type SayDone = (text: string, undo?: () => Promise<unknown>) => void;

export function useLiveNotice() {
  const [notice, setNotice] = useState<{
    text: string;
    undo?: () => Promise<unknown>;
  } | null>(null);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(
      // Only its own: due just as the next one was said and not yet drawn,
      // it would take that one away unseen.
      () => setNotice((current) => (current === notice ? null : current)),
      8000,
    );
    return () => window.clearTimeout(timer);
  }, [notice]);
  const say = useCallback<SayDone>(
    (text, undo) => setNotice({ text, undo }),
    [],
  );
  const undo = notice?.undo;
  return {
    say,
    notice: notice ? (
      <div
        role="status"
        className="fixed bottom-[calc(1.5rem+var(--app-inset-bottom,0px))] left-1/2 z-1500 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-(--text) px-4 py-2.5 text-sm font-semibold text-(--canvas) shadow-lg max-[780px]:bottom-[calc(5rem+var(--app-inset-bottom,0px)+var(--side-panel-below-edge,0px))]"
      >
        {notice.text}
        {undo ? (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              // This button goes: the keyboard stays with what is undone.
              document
                .querySelector<HTMLElement>("[data-side-panel]")
                ?.focus({ preventScroll: true });
              undo().catch((error: unknown) =>
                say(
                  getApiError(error).message || "Couldn't undo it.",
                  // Still to be had once there is a network again.
                  navigator.onLine ? undefined : undo,
                ),
              );
            }}
            className="min-h-8 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-sm! font-bold! text-(--canvas) underline"
          >
            Undo
          </button>
        ) : null}
      </div>
    ) : null,
  };
}

/** One line of a menu; what it does starts once the menu is put away. */
export function MenuAction({
  icon: ActionIcon,
  label,
  danger = false,
  onPick,
}: {
  icon: Icon;
  label: string;
  danger?: boolean;
  onPick: () => void;
}) {
  const dismissThen = useDropdownMenuDismissThen();
  return (
    <DropdownMenuItem
      className={`min-h-10 gap-2.5 font-semibold ${danger ? "text-(--danger)!" : ""}`}
      onClick={() => dismissThen(onPick)}
    >
      <ActionIcon size={17} aria-hidden="true" className="shrink-0" />
      {label}
    </DropdownMenuItem>
  );
}

/** Upload a picture, or go back to the default one. */
function PictureMenu({
  picture,
  trigger,
  base = null,
  onChange,
  onFailed,
  onBusy,
}: {
  picture: LivePictureProps;
  base?: string | null;
  trigger: (busy: boolean) => ComponentProps<typeof DropdownMenuTrigger>;
  onChange: (value: CoverValue) => void;
  onFailed: (message: string) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const own = picture.coverUrl !== null && picture.coverUrl !== base;
  const [busy, setBusyHere] = useState(false);
  const setBusy = (next: boolean) => {
    setBusyHere(next);
    onBusy?.(next);
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      onChange(await uploadCover(file));
    } catch (error) {
      onFailed(
        error instanceof CoverFileError
          ? error.message
          : getApiError(error).message || "The upload did not finish.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        aria-label="Picture file"
        className="hidden"
        onChange={(event) => {
          void upload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger disabled={busy} {...trigger(busy)} />
        <DropdownMenuContent align="start" className="min-w-56">
          <MenuAction
            icon={UploadSimple}
            label={own ? "Upload a different one" : "Upload a picture"}
            onPick={() => fileRef.current?.click()}
          />
          {own ? (
            <MenuAction
              icon={Image}
              label={
                base ? "Use the course picture" : "Use the default picture"
              }
              onPick={() => onChange({ coverMediaId: null, coverUrl: base })}
            />
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const pictureWait = (
  <span className="absolute inset-0 grid place-items-center rounded-[inherit] bg-black/50 text-white">
    <LoadingSpinnerIcon size={20} />
  </span>
);

/** "Meeting / 2 of 9", at the panel's top. */
export function PanelPlace({
  noun,
  position,
}: {
  noun: string;
  position: string | null;
}) {
  return (
    <>
      {noun}
      {position ? (
        <>
          <span aria-hidden="true"> / </span>
          <span className="font-semibold text-(--text-secondary)">
            {position}
          </span>
        </>
      ) : null}
    </>
  );
}

/** While an item is fetched. */
export function PanelWait() {
  return (
    <div className="grid gap-4 p-5" aria-hidden="true">
      <span className="h-16 animate-pulse rounded-xl bg-(--surface-strong) motion-reduce:animate-none" />
      <span className="h-11 animate-pulse rounded-xl bg-(--surface-strong) motion-reduce:animate-none" />
      <span className="h-56 animate-pulse rounded-2xl bg-(--surface-strong) motion-reduce:animate-none" />
    </div>
  );
}

/** On a button that is only an icon: how many are ticked behind it. */
export function CountBadge({ count }: { count: number }) {
  return count > 0 ? (
    <b
      aria-hidden="true"
      className="absolute -top-1.25 -right-1.25 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-(--accent) px-1 text-[0.6875rem] font-bold text-(--on-accent)"
    >
      {count}
    </b>
  ) : null;
}

/** People shown at first, and how many more each press adds. */
export const FEW_PEOPLE = 8;
export const MORE_PEOPLE = 20;

/** Somebody in it. With a `menu` the whole line opens it. */
export function PersonRow({
  person,
  word,
  menu,
}: {
  person: { name: string; avatarUrl: string | null };
  /** Under the name, and at the right. */
  word: { line: string | null; end: string | null };
  menu: ReactNode;
}) {
  const row = `flex min-h-18 w-full items-center gap-3 px-3.5 text-left`;
  const inside = (
    <>
      <StudentAvatar name={person.name} src={person.avatarUrl} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-[0.9375rem] font-semibold text-(--text)">
          {person.name}
        </span>
        {word.line ? (
          <span className="truncate text-[0.84375rem] text-(--muted)">
            {word.line}
          </span>
        ) : null}
      </span>
      {word.end ? (
        <span className="shrink-0 text-[0.8125rem] text-(--muted)">
          {word.end}
        </span>
      ) : null}
    </>
  );
  return (
    <li className={`border-0 border-t first:border-t-0 ${panelLineClasses}`}>
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`${person.name}: more`}
            className={`${row} cursor-pointer rounded-none! border-0 bg-transparent font-normal! hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
          >
            {inside}
            <DotsThree
              size={20}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--muted)"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div className={row}>{inside}</div>
      )}
    </li>
  );
}

/** What stands under the lines of a menu. */
export function MenuNote({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 px-2.5 py-2 text-[0.8125rem]/5 text-(--muted)">
      {children}
    </p>
  );
}

/** For a window opened from a menu: it has no button of its own on the screen. */
export const noButton = (
  <button type="button" hidden tabIndex={-1} aria-hidden="true" />
);

/** The panel's first line: picture, name, and whose it is. */
export function PanelLead({
  picture,
  line,
  onPicture,
  onFailed,
}: {
  picture: LivePictureProps & { title: string };
  line: string;
  /** Left out: the picture is only looked at. */
  onPicture?: (value: CoverValue) => void;
  onFailed: (message: string) => void;
}) {
  const image = <LivePicture {...picture} className="w-28 rounded-[10px]" />;
  return (
    <div className="flex items-center gap-3.5">
      {onPicture ? (
        <PictureMenu
          picture={picture}
          onChange={onPicture}
          onFailed={onFailed}
          trigger={(busy) => ({
            "aria-label": "Change the picture",
            title: "Change the picture",
            className:
              "relative shrink-0 cursor-pointer rounded-[10px] border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
            children: (
              <>
                {image}
                {busy ? (
                  pictureWait
                ) : (
                  <span className="absolute right-1 bottom-1 grid size-6 place-items-center rounded-[7px] bg-black/70 text-white">
                    <PencilSimple size={14} aria-hidden="true" />
                  </span>
                )}
              </>
            ),
          })}
        />
      ) : (
        image
      )}
      <div className="min-w-0">
        <h2 className="m-0 line-clamp-3 text-lg/6 font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-(--text)">
          {picture.title}
        </h2>
        <p className="m-0 mt-0.5 line-clamp-2 text-sm/5 text-(--muted)">
          {line}
        </p>
      </div>
    </div>
  );
}

/** Asked before a panel closes on a picture that is still on its way. */
export const stopPicture = {
  title: "Stop the upload?",
  description:
    "The picture is still uploading. If you leave, it stops and you have to pick it again.",
  confirmLabel: "Leave",
};

/** The picture as a field of a form. */
export function PictureField({
  picture,
  base = null,
  onChange,
  onFailed,
  onBusy,
}: {
  picture: LivePictureProps;
  /** The picture of its course, which it has without one of its own. */
  base?: string | null;
  onChange: (value: CoverValue) => void;
  onFailed: (message: string) => void;
  /** Its upload began or ended: saved meanwhile, the picture would be lost. */
  onBusy: (busy: boolean) => void;
}) {
  const own = !picture.coverUrl
    ? "Default picture"
    : picture.coverUrl === base
      ? "Course picture"
      : "Your picture";
  return (
    <div className="grid gap-1.5">
      <span className={fieldLabelClasses}>Picture</span>
      <PictureMenu
        picture={picture}
        base={base}
        onChange={onChange}
        onFailed={onFailed}
        onBusy={onBusy}
        trigger={(busy) => ({
          "aria-label": `Picture: ${own}. Change`,
          className: `${taskFieldClasses} flex h-15! cursor-pointer items-center gap-3 text-left font-medium! hover:bg-(--hover)`,
          children: (
            <>
              <span className="relative rounded-[6px]">
                <LivePicture {...picture} className="w-19.5 rounded-[6px]" />
                {busy ? pictureWait : null}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {busy ? "Uploading…" : own}
              </span>
              <span className="text-sm text-(--muted)">Change</span>
            </>
          ),
        })}
      />
    </div>
  );
}

/** What is wrong with a field, beside its name. */
export function FieldError({ children }: { children: string | null }) {
  return (
    <span role="alert" className="text-[0.8125rem] text-rose-500">
      {children}
    </span>
  );
}

/** A choice of yes or no: its name, what it does, and the switch. */
export function SwitchLine({
  label,
  line,
  checked,
  onChange,
}: {
  label: string;
  line?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-(--text)">
          {label}
        </span>
        {line ? (
          <span className="block text-[0.8125rem]/4.5 text-(--muted)">
            {line}
          </span>
        ) : null}
      </span>
      <ToggleSwitch checked={checked} label={label} onChange={onChange} />
    </div>
  );
}

/** A field that opens a list: what it is, and what is picked. */
export function PickButton({
  icon,
  label,
  children,
  ...props
}: Omit<ComponentProps<"button">, "type"> & {
  icon: ReactNode;
  /** "Length: 1 hour", for a screen reader. */
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={`${taskFieldClasses} flex cursor-pointer items-center gap-2.5 px-3.5! text-left font-medium! hover:bg-(--hover)`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <CaretDown
        size={14}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
    </button>
  );
}

const factClasses = `flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-none! border-0 border-t ${panelLineClasses} bg-transparent px-3.5 text-left text-sm! text-(--text) first:border-t-0`;

/** One fact in the panel: its name, an icon and what it is. */
export function Fact({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={factClasses}>
      <FactWords label={label} icon={icon}>
        {children}
      </FactWords>
    </div>
  );
}

function FactWords({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <span className="w-21 shrink-0 text-[0.8125rem] font-normal text-(--muted)">
        {label}
      </span>
      <span className="grid size-6 shrink-0 place-items-center text-(--muted)">
        {icon}
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
        {children}
      </span>
    </>
  );
}

/** A fact that is changed, or copied, by pressing it. */
export function FactButton({
  label,
  icon,
  end,
  children,
  ...props
}: Omit<ComponentProps<"button">, "type"> & {
  label: string;
  icon: ReactNode;
  end: ReactNode;
}) {
  return (
    <button
      type="button"
      {...props}
      className={`${factClasses} cursor-pointer hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
    >
      <FactWords label={label} icon={icon}>
        {children}
      </FactWords>
      <span className="shrink-0 text-(--muted)">{end}</span>
    </button>
  );
}

export interface PanelTab<Id extends string> {
  id: Id;
  label: string;
  icon: Icon;
  /** Its icon's colour while it is open. */
  tone: string;
  count?: number;
}

/** Details, People, Recordings: stays at the top while its part scrolls. */
export function PanelTabs<Id extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly PanelTab<Id>[];
  value: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Sections"
      className={`sticky top-0 z-2 -mx-5 flex h-12 shrink-0 gap-4 border-0 border-b bg-(--surface) px-5 max-sm:-mx-4 max-sm:px-4 ${panelLineClasses}`}
    >
      {tabs.map(({ id, label, icon: TabIcon, tone, count }) => {
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={`live-tab-${id}`}
            aria-selected={active}
            aria-controls="live-tab-panel"
            tabIndex={active ? 0 : -1}
            onKeyDown={handleRovingTabKeyDown}
            onClick={() => onChange(id)}
            className={`relative flex cursor-pointer items-center gap-2 rounded-none! border-0 bg-transparent px-1.5 text-sm! font-semibold! whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${active ? "text-(--text) after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-(--accent)" : "text-(--muted) hover:text-(--text)"}`}
          >
            <TabIcon
              size={17}
              weight={active ? "fill" : "regular"}
              aria-hidden="true"
              className={active ? tone : ""}
            />
            {label}
            {count ? (
              <span className="min-w-5 rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1.5 text-center text-xs/5 font-bold tabular-nums">
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The two buttons a small window, or a form, ends with. */
export function WindowButtons({
  no,
  yes,
  onNo,
  onYes,
  disabled = false,
  busy = false,
  danger = false,
}: {
  no: string;
  yes: string;
  onNo: () => void;
  /** Left out: the button sends the form it is in. */
  onYes?: () => void;
  disabled?: boolean;
  /** It is being sent, which "no" would not stop: both rest. */
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <div
      data-window-foot
      className={`flex justify-end gap-2 border-0 in-data-small-window:-mx-4 in-data-small-window:-mb-4 in-data-small-window:border-t in-data-small-window:px-4 in-data-small-window:py-3 max-[780px]:[&>button]:h-11 ${panelLineClasses}`}
    >
      <Button
        variant="quiet"
        motion="static"
        className="bg-transparent! text-sm! font-semibold! hover:bg-(--hover)!"
        disabled={busy}
        onClick={onNo}
      >
        {no}
      </Button>
      <Button
        type={onYes ? "button" : "submit"}
        variant={danger ? "danger" : "primary"}
        motion="static"
        elevation="flat"
        className="text-sm! font-semibold!"
        disabled={disabled || busy}
        onClick={onYes}
      >
        {yes}
      </Button>
    </div>
  );
}
