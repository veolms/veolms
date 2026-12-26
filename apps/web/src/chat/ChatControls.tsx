import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { ComponentProps, ReactNode } from "react";

import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";

import { cn } from "../lib/utils";
import { ChatAvatar } from "./ChatAvatar";

const CHAT_ICON_CONTEXT = { weight: "light" } as const;

/**
 * Default weight for chat icons ("light"): matches WhatsApp's clean outline
 * chrome across toolbars, headers, drawers and menus while keeping explicit
 * `weight="fill"` glyphs solid.
 */
export function ChatIconTheme({ children }: { children: ReactNode }) {
  return (
    <IconContext.Provider value={CHAT_ICON_CONTEXT}>
      {children}
    </IconContext.Provider>
  );
}

/** A round 40 px icon button (WhatsApp's header and panel icons). */
export const chatIconButton =
  "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) transition-colors hover:bg-(--chat-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent)";

/** WhatsApp's on/off switch. */
export function ChatToggle({
  checked,
  label,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-10.5 shrink-0 cursor-pointer rounded-full border-0 transition-colors disabled:cursor-default disabled:opacity-50",
        checked ? "bg-(--accent)" : "bg-(--switch-off-track)",
      )}
    >
      <span
        className={cn(
          "absolute top-0.75 size-4.5 rounded-full shadow-sm transition-[left]",
          checked ? "left-5.25 bg-(--on-accent)" : "left-0.75 bg-white",
        )}
      />
    </button>
  );
}

/**
 * The header of a panel that slides over the chat list (New chat,
 * Settings, Course groups…): a back arrow and a title, as in WhatsApp.
 */
export function ListPanelHeader({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-16 shrink-0 items-center gap-2 px-3">
      <button
        type="button"
        className={chatIconButton}
        onClick={onBack}
        aria-label="Back"
      >
        <ArrowLeft size={24} />
      </button>
      <h2 className="m-0 min-w-0 flex-1 truncate text-[1.15rem] font-semibold text-(--text)">
        {title}
      </h2>
      {children}
    </div>
  );
}

/** A chat's header: back (phones), picture, name and status, then its buttons. */
export function ChatHeader({
  title,
  subtitle,
  active,
  avatar,
  infoLabel,
  onBack,
  onOpenInfo,
  hidden = false,
  children,
}: {
  title: string;
  subtitle: string;
  /** Online or typing: the status line in the accent colour. */
  active: boolean;
  avatar: Pick<
    ComponentProps<typeof ChatAvatar>,
    "url" | "group" | "assistant" | "unnamed"
  >;
  infoLabel: string;
  onBack: () => void;
  /** Without it the name is not a button. */
  onOpenInfo?: (() => void) | undefined;
  hidden?: boolean;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        "z-10 flex h-16 shrink-0 items-center gap-1 border-b border-solid border-(--chat-line) bg-(--chat-panel) pr-2 pl-2 @[720px]/chat:pl-4",
        hidden && "hidden",
      )}
    >
      <button
        type="button"
        className={cn(chatIconButton, "text-(--text) @[720px]/chat:hidden")}
        onClick={onBack}
        aria-label="Back to chats"
      >
        <ArrowLeft size={24} weight="bold" />
      </button>
      <button
        type="button"
        onClick={onOpenInfo}
        disabled={!onOpenInfo}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent py-1 pr-2 pl-0 text-left text-(--text) disabled:cursor-default"
        aria-label={onOpenInfo ? infoLabel : undefined}
      >
        <ChatAvatar name={title} size="md" {...avatar} />
        <span className="min-w-0">
          <span className="block truncate text-[1rem] font-semibold">
            {title}
          </span>
          {subtitle ? (
            <span
              // Cut with "…" on the smallest screens; the whole line is in
              // the tooltip (and contact info shows it too).
              title={subtitle}
              className={cn(
                "block truncate text-[0.8rem]",
                active ? "text-(--accent-ink)" : "text-(--muted)",
              )}
            >
              {subtitle}
            </span>
          ) : null}
        </span>
      </button>
      {children}
    </header>
  );
}

/** The header of a drawer on the right (group info, message info). */
export function DrawerHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="flex h-16 shrink-0 items-center gap-3 border-b border-solid border-(--chat-line) px-3">
      <button
        type="button"
        className={chatIconButton}
        onClick={onClose}
        aria-label="Close"
      >
        <X size={24} />
      </button>
      <h2 className="m-0 text-[1.05rem] font-semibold text-(--text)">
        {title}
      </h2>
    </div>
  );
}

/** A settings row: title, optional note, and a control or chevron. */
export function SettingsRow({
  title,
  note,
  icon,
  onClick,
  children,
  danger = false,
}: {
  title: string;
  note?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
  danger?: boolean;
}) {
  const body = (
    <>
      {icon ? (
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center",
            danger ? "text-red-500" : "text-(--muted)",
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-[0.95rem]",
            danger ? "text-red-500" : "text-(--text)",
          )}
        >
          {title}
        </span>
        {note ? (
          <span className="mt-0.5 block text-[0.8rem] leading-snug text-(--muted)">
            {note}
          </span>
        ) : null}
      </span>
      {children}
    </>
  );
  const className =
    "flex w-full items-center gap-4 rounded-xl px-4 py-3.5 text-left";
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        className,
        "cursor-pointer border-0 bg-transparent hover:bg-(--chat-hover)",
      )}
    >
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

/**
 * The app's own select (ThemedSelect), sized for a settings row and shaped
 * like chat's inputs: a rounded pill of fixed width beside the label.
 */
export function ChatSelect<Value extends string>({
  value,
  options,
  ariaLabel,
  onValueChange,
  width = "w-40",
}: {
  value: Value;
  options: readonly ThemedSelectOption<Value>[];
  ariaLabel: string;
  onValueChange: (value: Value) => void;
  width?: string;
}) {
  return (
    <span className={cn("block shrink-0", width)}>
      <ThemedSelect<Value>
        ariaLabel={ariaLabel}
        value={value}
        options={options}
        onValueChange={onValueChange}
        triggerClassName="h-9! w-full! rounded-full! border-0! bg-(--chat-input)! px-3.5! text-[0.85rem]! font-medium! text-(--text)! shadow-none!"
      />
    </span>
  );
}

/** The rounded search box at the top of the list panels. */
export function SearchBox({
  id,
  value,
  placeholder,
  label,
  autoFocus = false,
  onChange,
  onEnter,
  onEscape,
  shortcut = false,
}: {
  id?: string;
  value: string;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onEnter?: () => void;
  onEscape?: () => void;
  /** The chat list's own search: Ctrl+K (⌘K on a Mac) jumps to it. */
  shortcut?: boolean;
}) {
  return (
    <label className="mx-3 mb-2 flex h-10 shrink-0 items-center gap-3 rounded-full bg-(--chat-input) px-4 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-(--accent)">
      <MagnifyingGlass
        size={18}
        className="shrink-0 text-(--muted)"
        aria-hidden="true"
      />
      <span className="sr-only">{label}</span>
      <input
        id={id}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        data-search-shortcut-target={shortcut ? "" : undefined}
        aria-keyshortcuts={
          shortcut ? SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS : undefined
        }
        className="min-w-0 flex-1 border-0 bg-transparent text-[0.9rem] text-(--text) outline-none placeholder:text-(--muted) supports-[-webkit-touch-callout:none]:text-base"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (value) onChange("");
            else onEscape?.();
          }
          if (event.key === "Enter") onEnter?.();
        }}
      />
      {shortcut && !value ? <SearchShortcutHint /> : null}
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:text-(--text)"
        >
          <X size={16} />
        </button>
      ) : null}
    </label>
  );
}
