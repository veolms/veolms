import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { HardDrivesIcon as HardDrives } from "@phosphor-icons/react/HardDrives";
import { ImageSquareIcon as ImageSquare } from "@phosphor-icons/react/ImageSquare";
import { KeyboardIcon as Keyboard } from "@phosphor-icons/react/Keyboard";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { MegaphoneIcon as Megaphone } from "@phosphor-icons/react/Megaphone";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { SubtitlesIcon as Subtitles } from "@phosphor-icons/react/Subtitles";
import { formatStorageBytes } from "@veolms/contracts";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";

import { cn } from "../lib/utils";
import { useBackDismiss } from "../navigation/useBackDismiss";
import {
  useAssistantInfo,
  useRemoveAssistantAvatar,
  useUploadAssistantAvatar,
} from "../services/assistant";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import {
  useChatPlatformSettings,
  useChatProfile,
  useUpdateChatProfile,
} from "../services/chat";
import { useMyStorage } from "../services/storage";
import { StorageSpaceDetails } from "../storage/StorageSpaceDetails";
import { AssistantAvatarMenu } from "./assistant/AssistantAvatarControl";
import {
  DICTATION_LANGS,
  isTouchOnlyDevice,
  setChatPrefs,
  type DictationLang,
  useChatPrefs,
  type ChatPattern,
  type ChatTextSize,
  type ChatWallpaper,
} from "../store/chatPrefs.store";
import { ChatAvatar } from "./ChatAvatar";
import { VOICE_TYPING_ENABLED } from "./useDictation";
import { BlockedPeople } from "./BlockedPeople";
import { ChatNotificationSettings } from "./ChatNotificationSettings";
import { NoticesSenderSettings } from "./NoticesSenderSettings";
import { SpeechToTextSettings } from "./SpeechToTextSettings";
import { ScheduledMessagesSettings } from "./schedule/ScheduledMessagesSettings";
import {
  ChatSelect,
  ChatToggle,
  ListPanelHeader,
  SettingsRow,
} from "./ChatControls";
import {
  CHAT_PATTERNS,
  CHAT_TEXT_SIZES,
  CHAT_WALLPAPERS,
} from "./chatWallpapers";
import { LoadError } from "../components/LoadError";

type Page =
  | "root"
  | "privacy"
  | "blocked"
  | "chats"
  | "wallpaper"
  | "notifications"
  | "storage"
  | "notices"
  | "speech"
  | "scheduled";

/** The page Back (or the arrow) returns to. */
const PARENT: Record<Page, Page> = {
  root: "root",
  privacy: "root",
  blocked: "privacy",
  chats: "root",
  wallpaper: "chats",
  notifications: "root",
  storage: "root",
  notices: "root",
  speech: "root",
  scheduled: "root",
};

const chevron = (
  <CaretRight size={18} className="text-(--muted)" aria-hidden="true" />
);

function Heading({ children }: { children: ReactNode }) {
  return (
    <h3 className="m-0 px-4 pt-4 pb-1 text-[0.8rem] font-semibold text-(--accent-ink)">
      {children}
    </h3>
  );
}

function RadioRow({
  checked,
  label,
  note,
  onSelect,
}: {
  checked: boolean;
  label: string;
  note?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className="flex w-full cursor-pointer items-center gap-4 rounded-xl border-0 bg-transparent px-4 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-solid",
          checked ? "border-(--accent)" : "border-(--chat-line-strong)",
        )}
      >
        {checked ? (
          <span className="size-2.5 rounded-full bg-(--accent)" />
        ) : null}
      </span>
      <span>
        <span className="block text-[0.95rem]">{label}</span>
        {note ? (
          <span className="block text-[0.78rem] text-(--muted)">{note}</span>
        ) : null}
      </span>
    </button>
  );
}

/**
 * WhatsApp's Settings, in the chat list's place: your profile, then
 * Privacy, Chats (Enter is send, text size, wallpaper), Notifications
 * (ChatNotificationSettings.tsx), Keyboard shortcuts and Blocked.
 * Privacy and Enter is send follow you; the rest stays on this device.
 */
export function ChatSettingsPanel({
  onBack,
  onShowShortcuts,
  onToast,
}: {
  onBack: () => void;
  onShowShortcuts: () => void;
  onToast: (message: string) => void;
}) {
  const [page, setPage] = useState<Page>("root");
  // Back steps out of a page (Privacy, Chats, Storage…) to Settings, and
  // out of Wallpaper to Chats, before it closes Settings.
  useBackDismiss({
    open: page !== "root",
    onDismiss: () => setPage("root"),
  });
  useBackDismiss({
    open: PARENT[page] !== "root",
    onDismiss: () => setPage((current) => PARENT[current]),
  });
  const me = useCurrentUser();
  const canManageChat = useCapabilities().can("chat.manage");
  const platform = useChatPlatformSettings(canManageChat);
  const assistant = useAssistantInfo();
  const uploadAssistantAvatar = useUploadAssistantAvatar();
  const removeAssistantAvatar = useRemoveAssistantAvatar();
  const profile = useChatProfile();
  const update = useUpdateChatProfile();
  const prefs = useChatPrefs();
  const storage = useMyStorage();
  const storageNote = storage.data
    ? storage.data.limitBytes === null
      ? `${formatStorageBytes(storage.data.usedBytes)} used`
      : `${formatStorageBytes(storage.data.usedBytes)} of ${formatStorageBytes(storage.data.limitBytes)} used`
    : "Space your photos, videos and files take";
  const touch = isTouchOnlyDevice();
  const values = profile.data ?? {
    showPresence: true,
    readReceipts: true,
    enterToSend: true,
  };
  const save = (patch: Partial<typeof values>) =>
    update.mutate(patch, {
      onError: () => onToast("Couldn’t save that. Try again."),
    });
  const panel = (title: string, back: Page, body: ReactNode) => (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title={title} onBack={() => setPage(back)} />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">{body}</div>
    </div>
  );

  if (page === "privacy") {
    // Switches drawn without the saved choices would show, and save, guesses.
    if (profile.isError && !profile.data)
      return panel(
        "Privacy",
        "root",
        <LoadError
          compact
          subject="your privacy settings"
          retrying={profile.isFetching}
          onRetry={() => void profile.refetch()}
        />,
      );
    return panel(
      "Privacy",
      "root",
      <>
        <Heading>Last seen and online</Heading>
        <div role="radiogroup" aria-label="Who can see my last seen and online">
          <RadioRow
            checked={values.showPresence}
            label="Everyone I chat with"
            onSelect={() => save({ showPresence: true })}
          />
          <RadioRow
            checked={!values.showPresence}
            label="Nobody"
            onSelect={() => save({ showPresence: false })}
          />
        </div>
        <p className="m-0 px-4 pt-1 pb-4 text-[0.8rem] leading-snug text-(--muted)">
          If you don’t share your last seen and online, you won’t see other
          people’s either.
        </p>
        <div className="my-1 h-px bg-(--chat-line)" />
        <div className="my-1 h-px bg-(--chat-line)" />
        <SettingsRow
          title="Blocked people"
          note="People you blocked can’t send you messages."
          icon={<Prohibit size={22} />}
          onClick={() => setPage("blocked")}
        >
          {chevron}
        </SettingsRow>
        {profile.data?.readReceiptsChoice ? (
          // For admins and instructors (as staff they read many chats):
          // learners always send read receipts.
          <SettingsRow
            title="Read receipts"
            note="For all chats; each chat's info can set it differently. Off: people won’t see blue ticks when you read their private messages (you won’t see theirs), and groups don’t count you for blue ticks. You never appear in a message’s read list unless you reply or react."
          >
            <ChatToggle
              checked={values.readReceipts}
              label="Read receipts"
              onChange={(on) => save({ readReceipts: on })}
            />
          </SettingsRow>
        ) : null}
      </>,
    );
  }

  if (page === "blocked") {
    return panel(
      "Blocked people",
      "privacy",
      <BlockedPeople onToast={onToast} />,
    );
  }

  if (page === "wallpaper") {
    return panel(
      "Wallpaper",
      "chats",
      <>
        <div
          className="relative mx-3 mt-1 h-36 overflow-hidden rounded-2xl"
          style={{ background: CHAT_WALLPAPERS[prefs.wallpaper].value }}
          data-chat-pattern={prefs.pattern}
          aria-hidden="true"
        >
          <div className="chat-wallpaper" />
          <div className="relative flex h-full flex-col justify-center gap-2 px-4">
            <span className="w-fit max-w-[70%] rounded-[20px] rounded-tl-[6px] bg-(--chat-in) px-2.5 pt-2 pb-1.5 text-[0.82rem] text-(--text)">
              Is the quiz open today?
            </span>
            <span className="ml-auto w-fit max-w-[70%] rounded-[20px] rounded-tr-[6px] bg-(--chat-out) px-2.5 pt-2 pb-1.5 text-[0.82rem] text-(--text)">
              Yes, until 9 PM 👍
            </span>
          </div>
        </div>
        <Heading>Colour</Heading>
        <div
          role="radiogroup"
          aria-label="Wallpaper colour"
          className="grid grid-cols-4 gap-3 px-4 pt-1"
        >
          {(Object.keys(CHAT_WALLPAPERS) as ChatWallpaper[]).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={prefs.wallpaper === id}
              onClick={() => setChatPrefs({ wallpaper: id })}
              className="flex cursor-pointer flex-col items-center gap-1.5 border-0 bg-transparent p-0 text-[0.74rem] text-(--muted)"
            >
              <span
                className={cn(
                  "relative flex aspect-square w-full items-center justify-center rounded-xl border-2 border-solid",
                  prefs.wallpaper === id
                    ? "border-(--accent)"
                    : "border-(--chat-line)",
                )}
                style={{ background: CHAT_WALLPAPERS[id].value }}
              >
                {prefs.wallpaper === id ? (
                  <Check
                    size={18}
                    className="text-(--accent-ink)"
                    aria-hidden="true"
                  />
                ) : null}
              </span>
              {CHAT_WALLPAPERS[id].label}
            </button>
          ))}
        </div>
        <Heading>Pattern</Heading>
        <div
          role="radiogroup"
          aria-label="Wallpaper pattern"
          className="grid grid-cols-3 gap-3 px-4 pt-1 pb-4"
        >
          {(Object.keys(CHAT_PATTERNS) as ChatPattern[]).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={prefs.pattern === id}
              onClick={() => setChatPrefs({ pattern: id })}
              className="flex cursor-pointer flex-col items-center gap-1.5 border-0 bg-transparent p-0 text-[0.74rem] text-(--muted)"
            >
              <span
                data-chat-pattern={id}
                className={cn(
                  "relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border-2 border-solid",
                  prefs.pattern === id
                    ? "border-(--accent)"
                    : "border-(--chat-line)",
                )}
                style={{ background: CHAT_WALLPAPERS[prefs.wallpaper].value }}
              >
                <span className="chat-wallpaper" />
                {prefs.pattern === id ? (
                  <Check
                    size={18}
                    className="relative text-(--accent-ink)"
                    aria-hidden="true"
                  />
                ) : null}
              </span>
              {CHAT_PATTERNS[id].label}
            </button>
          ))}
        </div>
      </>,
    );
  }

  if (page === "chats") {
    return panel(
      "Chats",
      "root",
      <>
        {isTouchOnlyDevice() ? (
          <SettingsRow
            title="Enter is send"
            note="On this phone. Off: Enter starts a new line; tap send to send."
          >
            <ChatToggle
              checked={prefs.phoneEnterToSend}
              label="Enter is send"
              onChange={(on) => setChatPrefs({ phoneEnterToSend: on })}
            />
          </SettingsRow>
        ) : (
          <SettingsRow
            title="Enter is send"
            note="Off: Enter starts a new line and Ctrl + Enter sends."
          >
            <ChatToggle
              checked={values.enterToSend}
              label="Enter is send"
              onChange={(on) => save({ enterToSend: on })}
            />
          </SettingsRow>
        )}
        {VOICE_TYPING_ENABLED ? (
          <SettingsRow
            title="Voice typing language"
            note="The language the voice typing button in the message box listens for. On this device."
          >
            <select
              value={prefs.dictationLang}
              onChange={(event) =>
                setChatPrefs({
                  dictationLang: event.target.value as DictationLang,
                })
              }
              aria-label="Voice typing language"
              className="h-9 max-w-44 cursor-pointer rounded-lg border border-solid border-(--chat-line-strong) bg-(--chat-input) px-2 text-[0.85rem] text-(--text)"
            >
              {DICTATION_LANGS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </SettingsRow>
        ) : null}
        <SettingsRow title="Message text size" note="On this device">
          <ChatSelect<ChatTextSize>
            ariaLabel="Message text size"
            value={prefs.textSize}
            onValueChange={(size) => setChatPrefs({ textSize: size })}
            options={(Object.keys(CHAT_TEXT_SIZES) as ChatTextSize[]).map(
              (size) => [size, CHAT_TEXT_SIZES[size].label] as const,
            )}
            width="w-32"
          />
        </SettingsRow>
        <SettingsRow
          title="Wallpaper"
          note={`${CHAT_WALLPAPERS[prefs.wallpaper].label} · ${
            prefs.pattern === "none"
              ? "no pattern"
              : CHAT_PATTERNS[prefs.pattern].label.toLowerCase()
          }`}
          icon={<ImageSquare size={22} />}
          onClick={() => setPage("wallpaper")}
        >
          {chevron}
        </SettingsRow>
        <p className="m-0 px-4 pt-2 text-[0.8rem] leading-snug text-(--muted)">
          Chats follow the app’s theme and colours, set in your profile’s
          appearance settings.
        </p>
      </>,
    );
  }

  if (page === "notifications") {
    return panel(
      "Notifications",
      "root",
      <ChatNotificationSettings onToast={onToast} />,
    );
  }

  if (page === "notices") {
    return panel(
      "Notices chat",
      "root",
      <NoticesSenderSettings onToast={onToast} />,
    );
  }

  if (page === "speech") {
    return panel(
      "Speak to text",
      "root",
      <SpeechToTextSettings onToast={onToast} />,
    );
  }

  if (page === "scheduled") {
    return panel(
      "Scheduled messages",
      "root",
      <ScheduledMessagesSettings onToast={onToast} />,
    );
  }

  if (page === "storage") {
    return panel(
      "Media storage",
      "root",
      <div className="px-3 py-3">
        <StorageSpaceDetails onToast={onToast} />
      </div>,
    );
  }

  const user = me.data;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="Settings" onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {user ? (
          // As in WhatsApp, your name and photo open your profile to edit.
          <Link
            to="/settings/profile"
            className="mb-2 flex items-center gap-4 rounded-xl px-4 py-4 text-inherit no-underline hover:bg-(--chat-hover)"
            aria-label="Edit your profile: photo and name"
          >
            <ChatAvatar
              name={user.displayName}
              url={user.avatarDataUrl ?? user.avatarSrcSet.at(-1)?.url ?? null}
              srcSet={user.avatarSrcSet}
              size="xl"
              className="size-16 text-[1.2rem]"
            />
            <span className="min-w-0">
              <span className="block truncate text-[1.05rem] font-medium text-(--text)">
                {user.displayName}
              </span>
              <span className="block truncate text-[0.84rem] text-(--muted)">
                {user.email ?? `@${user.username}`}
              </span>
            </span>
            <span className="ml-auto">{chevron}</span>
          </Link>
        ) : null}
        {assistant.data?.available && assistant.data.canEditAvatar ? (
          <AssistantAvatarMenu
            name={assistant.data.assistant?.name ?? "Claude"}
            upload={uploadAssistantAvatar}
            remove={removeAssistantAvatar}
            hasPhoto={Boolean(assistant.data.assistant?.avatarUrl)}
            onToast={onToast}
            triggerAriaLabel={`Update ${assistant.data.assistant?.name ?? "Claude"} assistant profile image`}
            triggerClassName="mb-2 flex w-full cursor-pointer items-center gap-4 rounded-xl border-0 bg-transparent px-4 py-3 text-left text-inherit hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-60"
            align="end"
          >
            {(busy) => (
              <>
                <ChatAvatar
                  name={assistant.data?.assistant?.name ?? "Claude"}
                  url={assistant.data?.assistant?.avatarUrl ?? null}
                  assistant
                  size="lg"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.98rem] font-medium text-(--text)">
                    {assistant.data?.assistant?.name ?? "Claude"} profile photo
                  </span>
                  <span className="block truncate text-[0.8rem] text-(--muted)">
                    {busy
                      ? "Saving photo…"
                      : assistant.data?.assistant?.avatarUrl
                        ? "Change or remove assistant photo"
                        : "Upload assistant profile photo"}
                  </span>
                </span>
                {chevron}
              </>
            )}
          </AssistantAvatarMenu>
        ) : null}
        <div className="mb-1 h-px bg-(--chat-line)" />
        <SettingsRow
          title="Privacy"
          note={
            profile.data?.readReceiptsChoice
              ? "Last seen and online, read receipts, blocked people"
              : "Last seen and online, blocked people"
          }
          icon={<LockSimple size={22} />}
          onClick={() => setPage("privacy")}
        >
          {chevron}
        </SettingsRow>
        <SettingsRow
          title="Chats"
          note="Enter is send, text size, wallpaper"
          icon={<ChatsCircle size={22} />}
          onClick={() => setPage("chats")}
        >
          {chevron}
        </SettingsRow>
        <SettingsRow
          title="Notifications"
          note="Message notifications, sounds, quiet hours"
          icon={<Bell size={22} />}
          onClick={() => setPage("notifications")}
        >
          {chevron}
        </SettingsRow>
        <SettingsRow
          title="Media storage"
          note={storageNote}
          icon={<HardDrives size={22} />}
          onClick={() => setPage("storage")}
        >
          {chevron}
        </SettingsRow>
        {canManageChat ? (
          <SettingsRow
            title="Notices chat"
            note="Name and picture of the chat that sends sign-in codes"
            icon={<Megaphone size={22} />}
            onClick={() => setPage("notices")}
          >
            {chevron}
          </SettingsRow>
        ) : null}
        {canManageChat ? (
          <SettingsRow
            title="Speak to text"
            note="On or off for the team, minutes a day, names to spell right"
            icon={<Subtitles size={22} />}
            onClick={() => setPage("speech")}
          >
            {chevron}
          </SettingsRow>
        ) : null}
        {canManageChat ? (
          <SettingsRow
            title="Scheduled messages"
            note={
              platform.data
                ? `Up to ${platform.data.maxScheduledPerPerson} waiting per person`
                : "How many can wait per person"
            }
            icon={<ClockCountdown size={22} />}
            onClick={() => setPage("scheduled")}
          >
            {chevron}
          </SettingsRow>
        ) : null}
        {touch ? null : (
          // A phone has no keyboard to use them with.
          <SettingsRow
            title="Keyboard shortcuts"
            note="Find chats and act on them without the mouse"
            icon={<Keyboard size={22} />}
            onClick={onShowShortcuts}
          >
            {chevron}
          </SettingsRow>
        )}
        <p className="m-0 flex items-start gap-2 px-4 pt-4 text-[0.78rem] leading-snug text-(--muted)">
          <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          Changes save as you make them.
        </p>
      </div>
    </div>
  );
}
