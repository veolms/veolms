import { CameraIcon as Camera } from "@phosphor-icons/react/Camera";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { ImagesIcon as Images } from "@phosphor-icons/react/Images";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { StopIcon as Stop } from "@phosphor-icons/react/Stop";
import { SubtitlesIcon as Subtitles } from "@phosphor-icons/react/Subtitles";
import { WaveformIcon as Waveform } from "@phosphor-icons/react/Waveform";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useQueryClient } from "@tanstack/react-query";
import {
  CHAT_BODY_MAX_CHARS,
  CHAT_MAX_ATTACHMENTS_PER_MESSAGE,
  CHAT_VOICE_MAX_SECONDS,
  CHAT_UPLOAD_MIME_TYPES,
  type ChatMessage,
  type ChatRoomDetail,
} from "@veolms/contracts";
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { fuzzyMatches } from "../lib/fuzzySearch";
import { cn } from "../lib/utils";
import {
  chatAccount,
  chatService,
  enqueueMessage,
  useChatMembers,
  useChatProfile,
  useEditMessage,
  type OutgoingFile,
} from "../services/chat";
import { getApiError } from "../lib/api-error";
import {
  chatDraftFiles,
  useChatDraftFiles,
} from "../store/chatDraftFiles.store";
import { chatDrafts as drafts } from "../store/chatDrafts.store";
import {
  chatDraftVoices,
  useChatDraftVoice,
  type DraftVoice,
} from "../store/chatDraftVoices.store";
import { chatMediaEdits } from "../store/chatMediaEdits.store";
import { isTouchOnlyDevice, useChatPrefs } from "../store/chatPrefs.store";
import { ChatFileError, prepareFile } from "./chatMedia";
import {
  saveSendQuality,
  savedSendQuality,
  type SendQuality,
} from "./mediaQuality";
import { formatDuration, plainPreview } from "./chatFormat";
import { CancelRecordingDialog } from "./ChatDialogs";
import { EmojiPanel } from "./EmojiPanel";
import { EmojiSuggestions } from "./EmojiSuggestions";
import { useEmojiAutocomplete } from "./useEmojiAutocomplete";
import {
  continueList,
  shortcutFor,
  toggleInline,
  toggleLines,
  type InlineMark,
  type LineMark,
} from "./composerFormat";
import { FormatBar } from "./FormatBar";
import {
  loadedMediaScreen,
  MediaSendLoader,
  preloadMediaScreen,
} from "./MediaSendLoader";
import { tidyDictation, useDictation } from "./useDictation";
import { SpeakToTextBar } from "./SpeakToTextBar";
import { fitSpeech, useSpeakToText } from "./useSpeakToText";
import { quoteMediaOf, quoteTitle, ReplyQuoteBody } from "./ReplyQuote";
import { sayRecording } from "./sayRecording";
import {
  looksLikeAudioFile,
  useVoiceRecorder,
  type VoiceRecording,
} from "./useVoiceRecorder";
import { WaitingFiles } from "./WaitingFiles";
import { WaitingVoice } from "./WaitingVoice";
import { useAssistantName } from "../services/assistant";
import {
  matchAssistantCommands,
  type AssistantCommand,
} from "./assistant/assistantCommands";
import { AssistantAttachmentTray } from "./assistant/AssistantAttachmentTray";
import { AssistantOptionsBar } from "./assistant/AssistantOptionsBar";
import { ComposerScheduleWindow } from "./schedule/ComposerScheduleWindow";
import { flyMessage } from "./schedule/flyingMessage.store";
import {
  matchScheduleCommands,
  readScheduleCommand,
  ScheduleCommands,
  type ScheduleCommand,
} from "./schedule/ScheduleCommands";
import { ScheduleNote } from "./schedule/ScheduleNote";
import type { ScheduleWindowHandle } from "./schedule/ScheduleWindow";
import { onReturn, rememberFiles, takeReturn } from "./schedule/scheduleUndo";
import { useSendLater } from "./schedule/useSendLater";

export interface ComposerHandle {
  addFiles: (files: File[]) => void;
  focus: () => void;
  /** Adds "@name " where the caret is (Mention, on a person's card). */
  mention: (person: { id: string; name: string }) => void;
  /** Starts the message with `prefix` (the assistant's job types). */
  startWith: (prefix: string) => void;
}

const DOCUMENT_ACCEPT = (CHAT_UPLOAD_MIME_TYPES.file as readonly string[]).join(
  ",",
);
const MEDIA_ACCEPT = [
  ...CHAT_UPLOAD_MIME_TYPES.image,
  ...CHAT_UPLOAD_MIME_TYPES.video,
].join(",");
const TYPING_EVERY_MS = 3_000;
const MENTION_QUERY_MAX_CHARS = 60;
const MENTION_QUERY_CHARS = /^[\p{L}\p{M}\p{N}_.\- \t]*$/u;
const MENTION_QUERY_END = /[\p{L}\p{M}\p{N}_.-]$/u;
const NEW_MENTION = /(^|\s)@([\p{L}\p{M}\p{N}_.-]{0,30})$/u;

const CANNOT_POST_TEXT: Record<string, string> = {
  staff_only: "Only admins can send messages",
  locked: "This group is locked. Nobody can send messages.",
  archived: "This group was archived.",
  muted: "You can't send messages to this group right now.",
  request_pending: "Waiting for them to accept your message request.",
  request_declined: "You can't send messages to this person.",
  direct_not_allowed: "You can't send messages to this person.",
  blocked: "You can't send messages to this person.",
  not_joined: "Join this course to send messages in its group.",
  notices: "This chat sends you account notices. You can't reply here.",
  staff_first:
    "Your instructor messages you first. Until then, ask in your course group.",
};

/**
 * The chats whose send screen is open, for this visit: it is still open when
 * another chat was looked at meanwhile. Closed with Back, or after a reload,
 * the files wait over the message box instead.
 */
const openSendScreens = new Set<string>();

/** A picked file is left out: what was kept for it goes. */
function letGo(file: OutgoingFile) {
  if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
  chatMediaEdits.forget(file.localId);
}

export const Composer = forwardRef<
  ComposerHandle,
  {
    room: ChatRoomDetail;
    viewerId: string | null;
    replyTo: ChatMessage | null;
    /** "Reply privately": the group the quoted message is from. */
    replyGroupName?: string | null;
    onCancelReply: () => void;
    /** Undo of a scheduled reply: what it quoted stands over the box again. */
    onReplyAgain?: (message: ChatMessage) => void;
    editing: ChatMessage | null;
    onDoneEditing: () => void;
    onEditLast: () => void;
    onError: (message: string) => void;
    mediaSlot: HTMLElement | null;
    /** The assistant's chat: "/" offers its commands. */
    assistant?: boolean;
    /**
     * A draft private chat (not on the server yet): text only, and Send
     * hands the text here; false (it failed) puts the text back.
     */
    onSendFirst?: (body: string) => Promise<boolean>;
    /** `/scheduled`: opens the list of what waits. */
    onOpenScheduled?: () => void;
  }
>(function Composer(
  {
    room,
    viewerId,
    replyTo,
    replyGroupName = null,
    onCancelReply,
    onReplyAgain,
    editing,
    onDoneEditing,
    onEditLast,
    onError,
    mediaSlot,
    assistant = false,
    onSendFirst,
    onOpenScheduled,
  },
  ref,
) {
  const client = useQueryClient();
  const assistantName = useAssistantName(assistant);
  // A quote from another chat is a "Reply privately" (from a group).
  const privateQuote =
    replyTo && replyTo.roomId !== room.id
      ? { roomId: replyTo.roomId, roomName: replyGroupName }
      : null;
  const [text, setText] = useState(() => drafts.get(room.id) ?? "");
  // Kept with the chat's draft, on this device, until sent.
  const files = useChatDraftFiles(room.id);
  const setFiles = (next: (files: OutgoingFile[]) => OutgoingFile[]) =>
    chatDraftFiles.update(room.id, next);
  const [sendScreenOpen, setSendScreenOpen] = useState(() =>
    openSendScreens.has(room.id),
  );
  function showSendScreen(open: boolean) {
    if (open) openSendScreens.add(room.id);
    else openSendScreens.delete(room.id);
    setSendScreenOpen(open);
  }
  function discardFiles() {
    for (const file of files) letGo(file);
    setFiles(() => []);
    showSendScreen(false);
  }
  // Standard (smaller) or HD for photos, videos and audio; this device
  // remembers the last choice, as WhatsApp does.
  const [quality, setQuality] = useState<SendQuality>(savedSendQuality);
  function changeQuality(next: SendQuality) {
    setQuality(next);
    saveSendQuality(next);
  }
  /** The draft that was in the box before Edit, put back afterwards. */
  const draftBeforeEditRef = useRef("");
  const prefs = useChatPrefs();
  /** Text selected in the box: the formatting bar shows. */
  const [hasSelection, setHasSelection] = useState(false);
  const [mentions, setMentions] = useState<Map<string, string>>(new Map());
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentionStartRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Opening the send screen, and its code arriving, each put a new box in the
  // old one's place: the cursor moves along, or the next words would be lost
  // or land in front of the others.
  const movingCursorRef = useRef<{
    start: number;
    end: number;
    focused: boolean;
  } | null>(null);
  const boxRef = useCallback((area: HTMLTextAreaElement) => {
    textareaRef.current = area;
    const cursor = movingCursorRef.current;
    if (cursor) {
      area.setSelectionRange(cursor.start, cursor.end);
      if (cursor.focused) area.focus({ preventScroll: true });
    }
    return () => {
      textareaRef.current = null;
      movingCursorRef.current = {
        start: area.selectionStart,
        end: area.selectionEnd,
        focused: document.activeElement === area,
      };
      // Only for a box that comes in the same moment.
      queueMicrotask(() => (movingCursorRef.current = null));
    };
  }, []);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const emojiPanelRef = useRef<HTMLDivElement>(null);
  // Back closes the emoji panel before it leaves the chat (as the "+" menu).
  useBackDismiss({ open: emojiOpen, onDismiss: () => setEmojiOpen(false) });
  // Posting taken away: the panel goes with the box, and its Back step with it.
  useEffect(() => {
    if (!room.me.canPost) setEmojiOpen(false);
  }, [room.me.canPost]);
  const emoji = useEmojiAutocomplete({
    textareaRef,
    blocked: emojiOpen || mentionQuery !== null,
    maxLength: CHAT_BODY_MAX_CHARS,
    onInsert: updateText,
    shouldSuppress: (area) =>
      NEW_MENTION.test(area.value.slice(0, area.selectionStart)),
    onLimit: () =>
      onError(`Messages can be up to ${CHAT_BODY_MAX_CHARS} characters.`),
  });
  const clearEmojiQuery = emoji.clear;
  // The assistant's commands ("/", or the first word being typed).
  const commandListboxId = useId();
  const [commandIndex, setCommandIndex] = useState(0);
  /** The text the command list was closed for (Escape), until it changes. */
  const [commandsClosedFor, setCommandsClosedFor] = useState<string | null>(
    null,
  );
  // Send later (`/schedule`): the window over the box, while a time is chosen.
  const later = useSendLater({
    enabled:
      room.me.canSchedule === true &&
      !assistant &&
      !onSendFirst &&
      onOpenScheduled !== undefined,
    onSeeAll: seeScheduled,
  });
  const planning = later.time !== null;
  const { close: closeLater, open: openLater } = later;
  const scheduleRef = useRef<ScheduleWindowHandle>(null);
  /** Where the caret is, for a command typed in the middle of the text. */
  const [caretAt, setCaretAt] = useState(0);
  /** Schedule was pressed with nothing written: the box says so. */
  const [nothingWritten, setNothingWritten] = useState(false);
  function seeScheduled() {
    showSendScreen(false);
    onOpenScheduled?.();
  }
  const replyAgainRef = useRef(onReplyAgain);
  replyAgainRef.current = onReplyAgain;
  // Undo gave a scheduled message back to this chat: its window opens again,
  // once a sent message being changed is saved.
  useEffect(() => {
    if (editing) return undefined;
    const take = () => {
      const back = takeReturn(room.id);
      if (!back) return;
      setMentions(new Map(drafts.mentions(room.id)));
      if (back.files) {
        openSendScreens.add(room.id);
        setSendScreenOpen(true);
      }
      const { replyTo: quoted } = back;
      // After the chat that just opened has cleared its own.
      if (quoted) queueMicrotask(() => replyAgainRef.current?.(quoted));
      openLater(back.at);
      textareaRef.current?.focus({ preventScroll: true });
    };
    take();
    return onReturn(take);
  }, [room.id, openLater, editing]);
  // A sent message being changed is saved, not scheduled.
  useEffect(() => {
    if (editing) closeLater();
  }, [editing, closeLater]);
  const [slowUntil, setSlowUntil] = useState(0);
  /** The draft chat's first message is on its way: one Send at a time. */
  const [sendingFirst, setSendingFirst] = useState(false);
  const [now, setNow] = useState(Date.now());
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const lastTypingRef = useRef(0);
  // Left before it was sent: it waits in this chat, like unsent text.
  const recorder = useVoiceRecorder({
    onLeave: (recording) => chatDraftVoices.set(room.id, recording),
  });
  const waitingVoice = useChatDraftVoice(room.id);
  const isGroup = room.kind !== "direct";
  // The other side sees "recording audio…" while this runs, through the
  // same call as "typing…". It ends when the recording is sent, cancelled,
  // held (at the length limit, or the microphone taken), or the chat is left.
  const tellsRecording =
    recorder.state === "recording" &&
    !recorder.limitReached &&
    !recorder.stopped &&
    room.kind !== "course" &&
    !onSendFirst;
  useEffect(() => {
    if (!tellsRecording) return;
    const say = () => sayRecording(room.id, "recording");
    say();
    const timer = window.setInterval(say, TYPING_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      sayRecording(room.id, "stopped");
    };
  }, [tellsRecording, room.id]);
  /**
   * Files are picked: the box is the send screen's caption. Not in
   * Claude's chat: there they wait in the box, as in the Claude app.
   */
  const staged =
    sendScreenOpen && files.length > 0 && mediaSlot !== null && !assistant;

  /** A picked @name, kept with the chat's draft so it still notifies. */
  function addMention(person: { id: string; name: string }) {
    setMentions((current) => new Map(current).set(person.id, person.name));
    drafts.addMention(room.id, person.id, person.name);
  }

  function clearMentionQuery() {
    mentionStartRef.current = null;
    setMentionQuery(null);
  }

  function startMention(value: string, caret: number) {
    const match = NEW_MENTION.exec(value.slice(0, caret));
    if (!match) return;
    const query = match[2]!;
    mentionStartRef.current = caret - query.length - 1;
    setMentionQuery(query);
  }

  function activeMentionAt(value: string, caret: number) {
    const start = mentionStartRef.current;
    if (start === null || caret <= start || value[start] !== "@") return null;
    if (value.slice(start + 1, caret) !== mentionQuery) return null;
    return { start, end: caret };
  }

  function updateText(value: string, fromTyping = false) {
    setText(value);
    setCommandIndex(0);
    setNothingWritten(false);
    if (!editing) drafts.set(room.id, value);
    const caret = textareaRef.current?.selectionStart ?? value.length;
    setCaretAt(caret);

    if (!fromTyping || !isGroup) {
      clearMentionQuery();
    } else {
      const start = mentionStartRef.current;
      if (start !== null && start < caret && value[start] === "@") {
        const rest = value.slice(start + 1, caret);
        if (
          rest.length <= MENTION_QUERY_MAX_CHARS &&
          !rest.startsWith(" ") &&
          !rest.includes("@") &&
          MENTION_QUERY_CHARS.test(rest)
        ) {
          setMentionQuery(
            rest === "" || MENTION_QUERY_END.test(rest) ? rest : null,
          );
        } else {
          clearMentionQuery();
          startMention(value, caret);
        }
      } else {
        clearMentionQuery();
        startMention(value, caret);
      }
    }
    const area = textareaRef.current;
    if (fromTyping && area) emoji.refresh(area, true);
    else clearEmojiQuery();
    if (
      room.kind !== "course" &&
      !onSendFirst &&
      value &&
      // A command is no message: nobody sees "typing…" for it.
      !(later.enabled && value.startsWith("/")) &&
      Date.now() - lastTypingRef.current > TYPING_EVERY_MS
    ) {
      lastTypingRef.current = Date.now();
      void chatService.typing(room.id).catch(() => {});
    }
  }

  // Voice typing: what was in the box when it started; the words heard go
  // after it, live, as in Claude's and ChatGPT's message box.
  const dictationBaseRef = useRef("");
  const dictation = useDictation({
    lang: prefs.dictationLang,
    onText: (said) => {
      const base = dictationBaseRef.current;
      const startsSentence = base.trim() === "" || /[.?!]\s*$/.test(base);
      const words = tidyDictation(said, startsSentence);
      const gap = base && words && !/\s$/.test(base) ? " " : "";
      // Past one message's length it is all kept, and the note says so.
      updateText(base + gap + words);
      requestAnimationFrame(() => {
        const area = textareaRef.current;
        if (area) area.scrollTop = area.scrollHeight;
      });
    },
    onError,
  });
  const listening = dictation.state !== "idle";
  function toggleDictation() {
    if (listening) {
      dictation.stop();
      return;
    }
    dictationBaseRef.current = text;
    dictation.start();
    textareaRef.current?.focus({ preventScroll: true });
  }
  // Speak to text (staff): the words come back as text after what is in
  // the box. Past one message's length, the rest waits and goes in the box
  // once this one is sent. In Claude's chat the text is sent at once (owner,
  // 10 Dec 2026), unless it is too long for one message or a message is
  // being edited.
  const speechLeftoverRef = useRef("");
  const speechSendRef = useRef(false);
  const speech = useSpeakToText({
    enabled: true,
    onError,
    onText: (said) => {
      const base = text;
      const gap = base && !/\s$/.test(base) ? " " : "";
      const { fits, rest } = fitSpeech(
        said,
        CHAT_BODY_MAX_CHARS - base.length - gap.length,
      );
      speechLeftoverRef.current = rest;
      speechSendRef.current = assistant && !rest && !editing;
      updateText(base + gap + fits);
      if (rest) {
        onError(
          "That's longer than one message. The rest goes in the box after you send this.",
        );
      }
      requestAnimationFrame(() => {
        const area = textareaRef.current;
        if (!area) return;
        area.focus({ preventScroll: true });
        area.setSelectionRange(area.value.length, area.value.length);
        area.scrollTop = area.scrollHeight;
      });
    },
  });
  // Another chat opened mid-recording: that recording is dropped.
  const cancelSpeechRef = useRef(speech.cancel);
  cancelSpeechRef.current = speech.cancel;
  useEffect(() => () => cancelSpeechRef.current(), [room.id]);
  // Back while recording asks first: the recording goes on, and only
  // "Cancel recording" goes back. A courtesy only: a browser's second Back
  // in a row gets past it, and the recorder then keeps a voice message as
  // the chat's draft. One already stopped is not asked about: Back leaves,
  // and it stays as the draft.
  const recording =
    (recorder.state === "recording" && !recorder.stopped) ||
    speech.phase !== "idle";
  const [askCancel, setAskCancel] = useState(false);
  const cancellingRef = useRef(false);
  const leaveRecording = useBackDismiss({
    open: room.me.canPost && recording,
    // Back again closes the question, and the recording goes on.
    onDismiss: () => {
      if (!cancellingRef.current) setAskCancel((asked) => !asked);
      return false;
    },
  });
  const keepRecording = useCallback(() => setAskCancel(false), []);
  useEffect(() => {
    if (!recording) setAskCancel(false);
  }, [recording, room.id]);
  function cancelRecordingAndGoBack() {
    setAskCancel(false);
    cancellingRef.current = true;
    speech.cancel();
    recorder.cancel();
    // The box's own step first, then the one Back was pressed for.
    leaveRecording(() => {
      cancellingRef.current = false;
      window.history.back();
    });
  }
  const editMessage = useEditMessage();
  // Settings › Chats › Enter is send (off: Enter starts a new line and
  // Ctrl/⌘ + Enter sends). On a phone Enter starts a new line unless
  // turned on there, as in WhatsApp.
  const accountEnterToSend = useChatProfile().data?.enterToSend ?? true;
  const enterToSend = isTouchOnlyDevice()
    ? prefs.phoneEnterToSend
    : accountEnterToSend;
  const memberSearch = mentionQuery?.trim().split(/\s+/u)[0] ?? "";
  const members = useChatMembers(
    isGroup && mentionQuery !== null ? room.id : null,
    memberSearch,
  );

  // Each chat keeps its own draft; on desktop the box is ready to type in.
  useEffect(() => {
    speechLeftoverRef.current = "";
    setText(drafts.get(room.id) ?? "");
    setSendScreenOpen(openSendScreens.has(room.id));
    setMentions(new Map(drafts.mentions(room.id)));
    mentionStartRef.current = null;
    setMentionQuery(null);
    clearEmojiQuery();
    if (window.matchMedia("(pointer: fine)").matches) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, [room.id, clearEmojiQuery]);

  useEffect(
    () =>
      drafts.onNotKept((why) =>
        onError(
          why === "storage-full"
            ? "Unsent messages can't be saved, as this device's storage is full. Send or copy them before you close the app."
            : "An unsent message is too long to keep on this device. Send or copy it before you close the app.",
        ),
      ),
    [onError],
  );

  // Text moved into this chat's draft while its box is open joins what is in
  // the box. During an edit it waits with the draft the edit put aside.
  useEffect(
    () =>
      drafts.onArrival(room.id, (joined) => {
        if (editing) {
          draftBeforeEditRef.current = joined;
          return;
        }
        // The caret stays in the words being typed, not after the moved ones.
        const area = textareaRef.current;
        const start = area?.selectionStart ?? 0;
        const end = area?.selectionEnd ?? 0;
        flushSync(() => setText(joined));
        area?.setSelectionRange(start, end);
      }),
    [room.id, editing],
  );

  // The emoji panel closes like a menu: Escape, wherever the focus is, and
  // a press outside it.
  useEffect(() => {
    if (!emojiOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setEmojiOpen(false);
      textareaRef.current?.focus();
    };
    const onPress = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !emojiPanelRef.current?.contains(target) &&
        !target.closest("[data-emoji-toggle]")
      )
        setEmojiOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, [emojiOpen]);

  const lastEditedRef = useRef<ChatMessage | null>(null);
  useEffect(() => {
    // Edit ended some other way (Reply on another message): the edited text
    // must not stay in the box, or sending it posts a duplicate.
    const ended = lastEditedRef.current;
    lastEditedRef.current = editing;
    if (!editing && ended) {
      setText((current) =>
        current === ended.body ? draftBeforeEditRef.current : current,
      );
    }
    if (editing) {
      draftBeforeEditRef.current = drafts.get(room.id) ?? "";
      mentionStartRef.current = null;
      setMentionQuery(null);
      clearEmojiQuery();
      setText(editing.body);
      requestAnimationFrame(() => {
        const area = textareaRef.current;
        area?.focus({ preventScroll: true });
        area?.setSelectionRange(area.value.length, area.value.length);
      });
    }
    // Only when Edit starts; the chat is the same while editing.
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (replyTo) textareaRef.current?.focus({ preventScroll: true });
  }, [replyTo]);

  // Text that no longer fits on one line beside the buttons gets the full
  // width. It keeps it until cut back to less than where it wrapped, so the
  // box never flips to and fro. Not the send screen's caption.
  const [wrapAt, setWrapAt] = useState<number | null>(null);
  const isLongText =
    !staged &&
    (text.includes("\n") || (wrapAt !== null && text.length >= wrapAt));

  // Speak to text and a recording (running or waiting) take the box's place:
  // it comes back as a new element, one line high until it is measured again.
  const boxShown =
    speech.phase === "idle" &&
    recorder.state !== "recording" &&
    !(waitingVoice && !editing && files.length === 0);

  // Grow with the text, up to about eight lines.
  useLayoutEffect(() => {
    const area = textareaRef.current;
    if (!area) return;
    area.style.height = "auto";
    if (wrapAt !== null && text.length < wrapAt) setWrapAt(null);
    else if (
      wrapAt === null &&
      !isLongText &&
      text &&
      area.scrollHeight > area.clientHeight + 4
    ) {
      setWrapAt(text.length);
    }
    area.style.height = `${Math.min(area.scrollHeight, 200)}px`;
  }, [text, staged, isLongText, wrapAt, boxShown]);

  // The box moved to the send screen or back: on a computer it is ready to
  // type in again.
  const wasStaged = useRef(staged);
  useEffect(() => {
    if (wasStaged.current === staged) return;
    wasStaged.current = staged;
    setEmojiOpen(false);
    if (window.matchMedia("(pointer: fine)").matches) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, [staged]);

  useEffect(() => {
    if (slowUntil <= Date.now()) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= slowUntil) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [slowUntil]);

  async function addFiles(picked: File[], asDocument = false) {
    if (onSendFirst) {
      onError("Send a message first; files can follow once the chat starts.");
      return;
    }
    if (!room.attachmentsAllowed && !room.me.canModerate) {
      onError("Files can't be sent in this group.");
      return;
    }
    // The box moves to the send screen: no emoji list stays behind.
    clearEmojiQuery();
    // The send screen is fetched while the files are read.
    if (!assistant) void preloadMediaScreen().catch(() => {});
    const room_left = CHAT_MAX_ATTACHMENTS_PER_MESSAGE - files.length;
    for (const file of picked.slice(0, room_left)) {
      try {
        const prepared = await prepareFile(
          file,
          asDocument,
          room.me.uploadMaxBytes,
        );
        setFiles((current) => [...current, prepared]);
        showSendScreen(true);
      } catch (error) {
        onError(
          error instanceof ChatFileError
            ? error.message
            : "This file can't be sent.",
        );
      }
    }
    if (picked.length > room_left) {
      onError(`Up to ${CHAT_MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
    }
    textareaRef.current?.focus({ preventScroll: true });
  }

  useImperativeHandle(ref, () => ({
    addFiles: (picked) => void addFiles(picked),
    focus: () => textareaRef.current?.focus({ preventScroll: true }),
    mention: (person) => {
      const area = textareaRef.current;
      const caret = area?.selectionStart ?? text.length;
      const lead = text.slice(0, caret);
      const before = `${lead}${lead && !/\s$/.test(lead) ? " " : ""}@${person.name} `;
      addMention(person);
      updateText(before + text.slice(caret));
      requestAnimationFrame(() => {
        area?.focus({ preventScroll: true });
        area?.setSelectionRange(before.length, before.length);
      });
    },
    startWith: (prefix) => {
      const area = textareaRef.current;
      const rest = text.replace(
        /^\s*(fix|build|research|ask|review):\s*/iu,
        "",
      );
      const value = `${prefix} ${rest}`;
      updateText(value);
      requestAnimationFrame(() => {
        area?.focus({ preventScroll: true });
        area?.setSelectionRange(value.length, value.length);
      });
    },
  }));

  function insertMention(person: { id: string; name: string }) {
    const area = textareaRef.current;
    const value = area?.value ?? text;
    const caret = area?.selectionStart ?? value.length;
    const active =
      area && area.selectionStart !== area.selectionEnd
        ? null
        : activeMentionAt(value, caret);
    if (!active) {
      clearMentionQuery();
      return;
    }
    const next = `${value.slice(0, active.start)}@${person.name} ${value.slice(active.end)}`;
    const afterMention = active.start + person.name.length + 2;
    addMention(person);
    clearMentionQuery();
    updateText(next);
    requestAnimationFrame(() => {
      area?.focus({ preventScroll: true });
      area?.setSelectionRange(afterMention, afterMention);
    });
  }

  /** Applies a WhatsApp format to the selection (or at the caret). */
  function applyFormat(mark: InlineMark | LineMark) {
    const area = textareaRef.current;
    if (!area) return;
    clearEmojiQuery();
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const edited =
      mark === "bullet" || mark === "number" || mark === "quote"
        ? toggleLines(text, start, end, mark)
        : toggleInline(text, start, end, mark);
    updateText(edited.text);
    requestAnimationFrame(() => {
      area.focus({ preventScroll: true });
      area.setSelectionRange(edited.start, edited.end);
    });
  }

  // The latest send, for one that waits a moment for an edited photo.
  const finishingRef = useRef(false);
  const sendRef = useRef<(finished?: boolean, at?: Date) => void>(() => {});
  sendRef.current = send;
  // Claude's chat: the spoken text goes as soon as it is in the box.
  useEffect(() => {
    if (!speechSendRef.current) return;
    speechSendRef.current = false;
    sendRef.current();
  }, [text]);

  /** The window's Schedule: what is in the box, at that time. */
  function schedule(at: Date) {
    if (speech.phase !== "idle") return;
    if (recorder.state === "recording") {
      void recorder.stop().then((recording) => sendVoice(recording, at));
    } else if (files.length === 0 && waitingVoice) {
      void sendVoice(waitingVoice, at);
    } else if (!text.trim() && files.length === 0) {
      setNothingWritten(true);
      const area = textareaRef.current;
      area?.focus({ preventScroll: true });
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        area?.closest("label")?.animate(
          [
            { opacity: 0, transform: "translateY(6px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 200, easing: "ease-out" },
        );
      }
    } else send(false, at);
  }

  function runCommand(word: ScheduleCommand["word"], rest: string) {
    updateText(rest);
    if (word === "scheduled") seeScheduled();
    else {
      later.start();
      textareaRef.current?.focus({ preventScroll: true });
    }
  }

  /** `at`: goes to the list of what waits, for that time. */
  function send(finished = false, at?: Date) {
    // The window is open: Enter and the round button do what it does.
    if (planning && !at) {
      scheduleRef.current?.save();
      return;
    }
    const command =
      later.enabled && !editing && !at ? readScheduleCommand(text) : null;
    if (command) {
      runCommand(command.word, command.rest);
      return;
    }
    if (listening) dictation.stop();
    clearEmojiQuery();
    const body = text.trim();
    // Too long, new or edited: the text stays in the box to be shortened.
    if (body.length > CHAT_BODY_MAX_CHARS) {
      onError(
        `Messages can be up to ${CHAT_BODY_MAX_CHARS.toLocaleString("en-IN")} characters. Shorten this one to send it.`,
      );
      return;
    }
    if (editing) {
      // Nothing to save: the edit stays open (Cancel editing leaves it).
      if (!body) return;
      if (body === editing.body) {
        onDoneEditing();
        setText(draftBeforeEditRef.current);
        return;
      }
      editMessage.mutate(
        { roomId: room.id, seq: editing.seq, body },
        { onError: (error) => onError(getApiError(error).message) },
      );
      onDoneEditing();
      setText(draftBeforeEditRef.current);
      return;
    }
    if (!body && files.length === 0) return;
    if (onSendFirst) {
      if (!body || sendingFirst) return;
      setSendingFirst(true);
      // The rest of a long Speak to text, in the box as after any send; the
      // draft chat takes the box's draft to the real chat once it exists.
      const leftover = speechLeftoverRef.current;
      speechLeftoverRef.current = "";
      setText(leftover);
      drafts.set(room.id, leftover);
      void onSendFirst(body).then((sent) => {
        setSendingFirst(false);
        // Signed out meanwhile: it is not the next person's.
        if (sent || chatAccount() !== viewerId) return;
        // Not sent: the text is back in the box, unless something new was
        // typed meanwhile (that stays; the error says this one failed).
        if ((drafts.get(room.id) ?? "").trim() !== leftover.trim()) return;
        speechLeftoverRef.current = leftover;
        updateText(body);
      });
      return;
    }
    // Edited photos: the bubble shows them as edited from the start.
    // Claude's chat has no editor, and Claude gets screenshots in HD so
    // their text stays readable.
    const editor = files.length > 0 && !assistant ? loadedMediaScreen() : null;
    const sendQuality: SendQuality = assistant ? "hd" : quality;
    // Edited before a reload: the editor puts the edits on, so it is fetched
    // first. Never sent without them (something may be covered or cut away).
    const edited = files.some((file) => {
      const { image, video } = chatMediaEdits.get(file.localId);
      return image !== null || video !== null;
    });
    if (edited && !editor) {
      if (finishingRef.current) return;
      finishingRef.current = true;
      void preloadMediaScreen()
        .then(
          () => true,
          () => {
            onError(
              "The photo editor couldn’t be opened. Check your connection.",
            );
            return false;
          },
        )
        .then((ready) => {
          finishingRef.current = false;
          if (ready) sendRef.current(false, at);
        });
      return;
    }
    if (editor && !finished && !editor.previewsReady(files)) {
      if (finishingRef.current) return;
      finishingRef.current = true;
      void editor.finishPreviews(files).finally(() => {
        finishingRef.current = false;
        sendRef.current(true, at);
      });
      return;
    }
    // For Undo, before the edits are put on: what is in the box now.
    const draft = rememberFiles(files);
    const outgoing = editor ? editor.takeEdited(files, sendQuality) : files;
    const mentioned = [...mentions]
      .filter(([id, name]) => id !== "everyone" && body.includes(`@${name}`))
      .map(([id, name]) => ({ id, name }));
    // Off the screen now; their copy on this device goes once the message
    // has its own.
    const filesSafe = files.length > 0 ? chatDraftFiles.take(room.id) : null;
    const clientId = crypto.randomUUID();
    void enqueueMessage(
      client,
      viewerId,
      {
        clientId,
        schedule: at ? { sendAt: at.toISOString() } : null,
        roomId: room.id,
        body,
        replyTo: replyTo
          ? {
              seq: replyTo.seq,
              senderName: replyTo.sender?.name ?? null,
              preview: plainPreview(replyTo.body).slice(0, 120),
              media: quoteMediaOf(replyTo.attachments),
              ...(replyTo.seq === 0 ? { clientId: replyTo.id } : {}),
              ...privateQuote,
            }
          : null,
        mentions: mentioned.map((person) => person.id),
        mentioned,
        mentionAll: room.me.canModerate && /(^|\s)@everyone\b/.test(body),
        files: outgoing,
        quality: sendQuality,
      },
      filesSafe ?? undefined,
    );
    if (at) {
      const message = { roomId: room.id, clientId };
      later.scheduled(message, at, {
        text: body,
        mentioned,
        voice: null,
        replyTo,
        ...draft,
      });
      flyMessage(
        {
          roomId: room.id,
          body,
          files: outgoing,
          mentions: mentioned.map((person) => person.id),
          mentioned,
          mentionAll: false,
        },
        at,
      );
    }
    // The rest of a long Speak to text, ready for the next message.
    const leftover = speechLeftoverRef.current;
    speechLeftoverRef.current = "";
    setText(leftover);
    if (leftover) drafts.set(room.id, leftover);
    else drafts.delete(room.id);
    showSendScreen(false);
    setMentions(new Map());
    clearMentionQuery();
    onCancelReply();
    if (!at && room.slowModeSeconds > 0 && !room.me.canModerate) {
      setSlowUntil(Date.now() + room.slowModeSeconds * 1000);
      setNow(Date.now());
    }
  }

  async function sendVoice(
    recording: VoiceRecording | DraftVoice | null,
    at?: Date,
  ) {
    if (!recording) return;
    // A broken file is never sent as if it were fine: nobody could play it.
    if (!(await looksLikeAudioFile(recording.blob, recording.mimeType))) {
      onError(
        "That voice message didn’t record properly. Please record it again.",
      );
      return;
    }
    // One that waited in this chat, rather than one just recorded.
    const waited = "clientId" in recording ? recording : null;
    if (waited && !(await chatDraftVoices.take(waited))) {
      onError("That recording was already sent or deleted.");
      return;
    }
    const clientId = waited?.clientId ?? crypto.randomUUID();
    const message = {
      clientId,
      schedule: at ? { sendAt: at.toISOString() } : null,
      roomId: room.id,
      body: "",
      replyTo: replyTo
        ? {
            seq: replyTo.seq,
            senderName: replyTo.sender?.name ?? null,
            preview: plainPreview(replyTo.body).slice(0, 120),
            media: quoteMediaOf(replyTo.attachments),
            ...(replyTo.seq === 0 ? { clientId: replyTo.id } : {}),
            ...privateQuote,
          }
        : null,
      mentions: [],
      mentionAll: false,
      files: [
        {
          // One per message, so a second tab's copy is the same file.
          localId: clientId,
          file: recording.blob,
          kind: "audio" as const,
          name: `Voice message ${new Date().toISOString().slice(0, 16).replace("T", " ")}.${recording.mimeType.includes("mp4") ? "m4a" : "weba"}`,
          mimeType: recording.mimeType,
          durationMs: recording.durationMs,
          waveform: recording.waveform,
          previewUrl: URL.createObjectURL(recording.blob),
          progress: 0,
          attachment: null,
        },
      ],
    };
    void enqueueMessage(
      client,
      viewerId,
      message,
      waited ? () => chatDraftVoices.handedOver(waited) : undefined,
    );
    if (at) {
      later.scheduled(message, at, {
        text: "",
        mentioned: [],
        ...rememberFiles([]),
        voice: recording,
        replyTo,
      });
      flyMessage(message, at);
    }
    onCancelReply();
  }

  if (!room.me.canPost) {
    return (
      <div className="border-t border-solid border-(--chat-line) bg-(--chat-panel) px-4 pt-4 pb-[max(1rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-4 text-center text-[0.88rem] text-(--muted)">
        {room.me.cannotPostReason === "muted" && room.me.restriction?.until
          ? `You can't send messages to this group until ${new Date(room.me.restriction.until).toLocaleString()}.`
          : (CANNOT_POST_TEXT[room.me.cannotPostReason ?? ""] ??
            "You can't send messages here.")}
      </div>
    );
  }

  const slowLeft = Math.max(0, Math.ceil((slowUntil - now) / 1000));
  const canSend =
    (text.trim().length > 0 || files.length > 0) &&
    (slowLeft === 0 || planning) &&
    !sendingFirst;
  const iconButton =
    "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:bg-(--chat-hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-40";
  const mentionQueryText = mentionQuery ?? "";
  const mentionOptions =
    members.data?.pages[0]?.members
      ?.filter((member) => member.id !== viewerId)
      .map((member) => ({
        member,
        fuzzy: fuzzyMatches(mentionQueryText, member.name, member.title),
      }))
      .sort((a, b) => Number(b.fuzzy) - Number(a.fuzzy))
      .slice(0, 6)
      .map(({ member }) => member) ?? [];
  const showMentionEveryone =
    mentionQuery !== null &&
    room.me.canModerate &&
    fuzzyMatches(mentionQueryText, "everyone");
  const showMentionPicker =
    mentionQuery !== null &&
    !emojiOpen &&
    (!members.isLoading || showMentionEveryone || mentionOptions.length > 0);
  const showMentionEmpty =
    showMentionPicker &&
    !members.isLoading &&
    !showMentionEveryone &&
    mentionOptions.length === 0;
  const showEmojiSuggestions = emoji.tray !== null;

  const commandOptions: readonly AssistantCommand[] =
    // Files wait in the box in Claude's chat, so "fix:" works with them.
    assistant && !editing && commandsClosedFor !== text
      ? matchAssistantCommands(text)
      : [];
  const showCommands =
    commandOptions.length > 0 && !emojiOpen && mentionQuery === null;
  const activeCommand = showCommands
    ? (commandOptions[Math.min(commandIndex, commandOptions.length - 1)] ??
      null)
    : null;
  // "/schedule" and "/scheduled" (the team), in the same place.
  const typedCommand =
    later.enabled &&
    !planning &&
    !editing &&
    !emojiOpen &&
    mentionQuery === null &&
    commandsClosedFor !== text
      ? matchScheduleCommands(text, caretAt)
      : null;
  const scheduleCommand = typedCommand
    ? (typedCommand.options[commandIndex] ?? typedCommand.options[0] ?? null)
    : null;
  function pickSchedule(command: ScheduleCommand) {
    if (!typedCommand) return;
    const { from, to } = typedCommand;
    runCommand(command.word, (text.slice(0, from) + text.slice(to)).trim());
  }
  function pickCommand(command: AssistantCommand) {
    const area = textareaRef.current;
    updateText(command.insert);
    setCommandIndex(0);
    requestAnimationFrame(() => {
      area?.focus({ preventScroll: true });
      area?.setSelectionRange(command.insert.length, command.insert.length);
    });
  }

  const replyBar =
    replyTo || editing ? (
      <div className="mb-2 flex items-center gap-2 rounded-lg border-l-4 border-solid border-(--accent) bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-3 py-2">
        {editing ? (
          <PencilSimple
            size={16}
            className="text-(--accent-ink)"
            aria-hidden="true"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <ReplyQuoteBody
            // A new quote starts clean: another message’s photo never stands
            // in while this one’s loads.
            key={(editing ?? replyTo)?.clientId ?? (editing ?? replyTo)?.id}
            title={
              editing
                ? "Edit message"
                : quoteTitle(
                    replyTo?.sender?.id === viewerId
                      ? "You"
                      : (replyTo?.sender?.name ?? "Message"),
                    privateQuote?.roomName,
                  )
            }
            text={(editing ?? replyTo)?.body ?? ""}
            media={quoteMediaOf((editing ?? replyTo)?.attachments ?? [])}
          />
        </div>
        <button
          type="button"
          className={iconButton}
          aria-label={editing ? "Cancel editing" : "Cancel reply"}
          onClick={() => {
            if (editing) {
              onDoneEditing();
              setText(draftBeforeEditRef.current);
            } else onCancelReply();
          }}
        >
          <X size={20} />
        </button>
      </div>
    ) : null;

  // What opens over the box: mentions, emoji, formatting.
  const pickers = (
    <>
      {typedCommand ? (
        <ScheduleCommands
          id={commandListboxId}
          options={typedCommand.options}
          active={scheduleCommand}
          full={later.limit}
          onPick={pickSchedule}
          className={staged ? "right-0 left-0" : undefined}
        />
      ) : null}
      {later.time ? (
        <ComposerScheduleWindow
          windowRef={scheduleRef}
          textareaRef={textareaRef}
          value={later.time}
          onChange={later.setTime}
          onSave={schedule}
          escapeTaken={emojiOpen || showMentionPicker || emoji.tray !== null}
          onClose={() => {
            closeLater();
            setNothingWritten(false);
            textareaRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {later.enabled ? (
        <ScheduleNote
          place="chat"
          onSeeAll={seeScheduled}
          className={cn(
            "bottom-[calc(100%+14px)]",
            // The list of commands stands in the same place.
            typedCommand && "hidden",
          )}
        />
      ) : null}
      {showCommands ? (
        <div
          id={commandListboxId}
          role="listbox"
          aria-label={`${assistantName} commands`}
          className="absolute right-3 bottom-full left-3 z-40 mb-1 max-h-72 overflow-y-auto rounded-xl border border-(--chat-line) bg-(--chat-in) p-1 shadow-[0_18px_48px_rgb(0_0_0/0.3)]"
        >
          {commandOptions.map((command) => (
            <button
              key={command.word}
              id={`${commandListboxId}-${command.word}`}
              type="button"
              role="option"
              aria-selected={command === activeCommand}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pickCommand(command)}
              className={cn(
                "grid w-full cursor-pointer grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-3 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left hover:bg-(--chat-hover)",
                command === activeCommand && "bg-(--chat-hover)",
              )}
            >
              {/* One column width for every word, so the labels line up. */}
              <span>
                <code className="rounded-md bg-(--accent-soft) px-1.5 py-0.5 text-[0.8rem] font-semibold text-(--accent-ink)">
                  /{command.word}
                </code>
              </span>
              <span className="min-w-0">
                <span className="block text-[0.88rem] text-(--text)">
                  {command.label}
                </span>
                <span className="block truncate text-[0.75rem] text-(--muted)">
                  {command.hint.replace("Claude", () => assistantName)}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {showMentionPicker ? (
        <div className="absolute right-3 bottom-full left-3 z-40 mb-1 max-h-60 overflow-y-auto rounded-xl border border-(--chat-line) bg-(--chat-in) p-1 shadow-[0_18px_48px_rgb(0_0_0/0.3)]">
          {showMentionEveryone ? (
            <MentionOption
              name="everyone"
              note="Notify the whole group"
              onPick={() => insertMention({ id: "everyone", name: "everyone" })}
            />
          ) : null}
          {mentionOptions.map((member) => (
            <MentionOption
              key={member.id}
              name={member.name}
              note={member.isAdmin ? "Group admin" : undefined}
              onPick={() => insertMention(member)}
            />
          ))}
          {showMentionEmpty ? (
            <p className="px-2.5 py-2 text-[0.88rem] text-(--muted)">
              No members found
            </p>
          ) : null}
        </div>
      ) : null}

      {emoji.tray ? <EmojiSuggestions {...emoji.tray} /> : null}

      {hasSelection && !emojiOpen && !showEmojiSuggestions ? (
        <FormatBar onFormat={applyFormat} />
      ) : null}

      <EmojiPanel
        open={emojiOpen}
        ref={emojiPanelRef}
        // WhatsApp: the panel spans the chat above the message box.
        className="absolute inset-x-2 bottom-full z-40 mb-2"
        onPick={(emoji) => {
          const area = textareaRef.current;
          const start = area?.selectionStart ?? text.length;
          const end = area?.selectionEnd ?? text.length;
          updateText(text.slice(0, start) + emoji + text.slice(end));
          requestAnimationFrame(() => {
            area?.focus({ preventScroll: true });
            area?.setSelectionRange(start + emoji.length, start + emoji.length);
          });
        }}
      />
    </>
  );
  const emojiButton = (
    <button
      type="button"
      className={cn(iconButton, emojiOpen && "text-(--accent-ink)")}
      aria-label="Emoji"
      aria-expanded={emojiOpen}
      data-emoji-toggle
      onClick={() => {
        clearEmojiQuery();
        setEmojiOpen((open) => !open);
      }}
    >
      <Smiley size={24} />
    </button>
  );
  // Voice typing, beside the voice message button.
  const speakButton = speech.available ? (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        void speech.start();
      }}
      // One recording at a time.
      disabled={speech.secondsLeft <= 0 || recorder.starting}
      aria-label="Speak to text"
      title={
        speech.secondsLeft <= 0
          ? "You've used today's Speak to text minutes"
          : assistant
            ? `Speak to text: speak, and the text is sent to ${assistantName}`
            : "Speak to text: speak, then edit the text before sending"
      }
      className={cn(
        iconButton,
        speech.starting && "animate-pulse text-(--accent-ink)",
      )}
      aria-busy={speech.starting || undefined}
    >
      <Subtitles size={22} />
    </button>
  ) : dictation.supported ? (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        toggleDictation();
      }}
      aria-pressed={listening}
      aria-label={listening ? "Stop voice typing" : "Voice typing"}
      title={
        listening
          ? "Stop voice typing"
          : "Voice typing: speak, and your words are typed here"
      }
      className={cn(
        iconButton,
        "relative",
        listening && "bg-red-500 text-white hover:bg-red-500 hover:text-white",
      )}
    >
      {listening ? (
        <>
          <span
            aria-hidden="true"
            className="absolute inset-0 animate-ping rounded-full bg-red-500/40 motion-reduce:animate-none"
          />
          <Stop size={14} weight="fill" className="relative" />
        </>
      ) : (
        <Waveform size={22} />
      )}
    </button>
  ) : null;
  const messageBox = (
    <label
      className={cn(
        "flex min-h-10 min-w-0 items-center rounded-2xl bg-(--chat-input) px-3.5",
        isLongText ? "order-1 w-full flex-none" : "flex-1",
      )}
    >
      <span className="sr-only">Type a message</span>
      <textarea
        id="chat-composer"
        ref={boxRef}
        rows={1}
        value={text}
        {...emoji.aria}
        {...(scheduleCommand
          ? {
              "aria-controls": commandListboxId,
              "aria-activedescendant": `${commandListboxId}-${scheduleCommand.word}`,
            }
          : {})}
        placeholder={
          listening
            ? "Listening… speak now"
            : assistant
              ? `Message ${assistantName}, or type / for commands`
              : files.length > 0
                ? "Add a caption"
                : planning
                  ? nothingWritten
                    ? "Write the message first"
                    : window.innerWidth < 360
                      ? "Message"
                      : "Text, file or voice"
                  : "Type a message"
        }
        onChange={(event) => updateText(event.target.value, true)}
        onPaste={(event) => {
          const pasted = [...event.clipboardData.files];
          if (pasted.length > 0) {
            event.preventDefault();
            void addFiles(pasted);
          }
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          void addFiles([...event.dataTransfer.files]);
        }}
        onSelect={(event) => {
          const area = event.currentTarget;
          setHasSelection(area.selectionStart !== area.selectionEnd);
          setCaretAt(area.selectionStart);
          emoji.refresh(area);
        }}
        onClick={(event) => {
          if (later.enabled) setCommandsClosedFor(null);
          emoji.refresh(event.currentTarget);
        }}
        onCompositionStart={emoji.onCompositionStart}
        onCompositionEnd={(event) =>
          emoji.onCompositionEnd(event.currentTarget)
        }
        onBlur={() => {
          setHasSelection(false);
          if (typedCommand) setCommandsClosedFor(text);
          clearMentionQuery();
          clearEmojiQuery();
        }}
        onKeyDown={(event) => {
          // WhatsApp's formatting keys: Ctrl/⌘+B, I, Shift+X, Shift+M…
          const format = shortcutFor(event);
          if (format) {
            event.preventDefault();
            applyFormat(format);
            return;
          }
          if (
            (activeCommand || scheduleCommand) &&
            !event.nativeEvent.isComposing
          ) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const count =
                typedCommand?.options.length ?? commandOptions.length;
              const step = event.key === "ArrowDown" ? 1 : -1;
              setCommandIndex(
                (Math.min(commandIndex, count - 1) + step + count) % count,
              );
              return;
            }
            if (
              (event.key === "Enter" && !event.shiftKey) ||
              event.key === "Tab"
            ) {
              event.preventDefault();
              if (scheduleCommand) pickSchedule(scheduleCommand);
              else if (activeCommand) pickCommand(activeCommand);
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setCommandsClosedFor(text);
              return;
            }
          }
          const area = event.currentTarget;
          if (emoji.onKeyDown(event)) return;
          // With the window open, or on a command, Enter never makes a line,
          // on a phone too.
          const entersPlan =
            planning ||
            (later.enabled && !editing && readScheduleCommand(text) !== null);
          const sending =
            event.key === "Enter" &&
            (enterToSend || entersPlan
              ? !event.shiftKey
              : event.ctrlKey || event.metaKey);
          // A new line in a list or quote carries it on.
          if (
            event.key === "Enter" &&
            !sending &&
            !event.nativeEvent.isComposing &&
            mentionQuery === null
          ) {
            const area = event.currentTarget;
            if (area.selectionStart === area.selectionEnd) {
              const next = continueList(text, area.selectionStart);
              if (next) {
                event.preventDefault();
                updateText(next.text);
                requestAnimationFrame(() =>
                  area.setSelectionRange(next.caret, next.caret),
                );
                return;
              }
            }
          }
          const firstMentionOption = mentionOptions[0];
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            mentionQuery !== null &&
            firstMentionOption
          ) {
            event.preventDefault();
            insertMention(firstMentionOption);
          } else if (sending && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          } else if (event.key === "Escape") {
            if (mentionQuery !== null) clearMentionQuery();
            else if (emojiOpen) setEmojiOpen(false);
            else if (editing) {
              onDoneEditing();
              setText(draftBeforeEditRef.current);
            } else if (replyTo) onCancelReply();
            else return;
            event.stopPropagation();
          } else if (
            event.key === "ArrowUp" &&
            text === "" &&
            files.length === 0 &&
            !planning
          ) {
            event.preventDefault();
            onEditLast();
          }
        }}
        className="max-h-50 min-h-6 w-full resize-none border-0 bg-transparent py-2 text-[0.94rem] leading-6 text-(--text) outline-none placeholder:text-(--muted) supports-[-webkit-touch-callout:none]:text-base"
      />
    </label>
  );
  const showSend =
    canSend ||
    editing ||
    slowLeft > 0 ||
    files.length > 0 ||
    onSendFirst ||
    planning;
  const canRecord =
    !editing &&
    !onSendFirst &&
    (slowLeft === 0 || planning) &&
    files.length === 0;
  const micButton = (
    <button
      type="button"
      // Until the microphone delivers sound; Send then takes its place.
      className={cn(
        iconButton,
        recorder.starting && "animate-pulse text-(--accent-ink)",
      )}
      aria-busy={recorder.starting || undefined}
      aria-label="Record voice message"
      // One recording at a time.
      disabled={speech.starting}
      onClick={() => {
        void recorder.start().then((problem) => {
          if (problem) onError(problem);
        });
      }}
    >
      <Microphone size={24} />
    </button>
  );
  const cancelRecordingButton = (
    <button
      type="button"
      className={iconButton}
      aria-label="Cancel recording"
      onClick={recorder.cancel}
    >
      <Trash size={22} />
    </button>
  );
  // Speak to text takes the message box's place, wherever that box is: under
  // the send screen nobody could see it, or finish it.
  const speaking = speech.phase !== "idle";
  const speechBar = speaking ? (
    <SpeakToTextBar
      speech={speech}
      iconButton={iconButton}
      sendsAtOnce={assistant && !editing}
    />
  ) : null;
  const sendButton = (
    <button
      type="button"
      onClick={() => send()}
      // Files never go without the caption being spoken for them.
      disabled={speaking || (editing ? !text.trim() : !canSend && !planning)}
      aria-label={
        editing
          ? "Save"
          : planning
            ? staged
              ? "Schedule files"
              : "Schedule"
            : slowLeft > 0
              ? `Slow mode: wait ${slowLeft} seconds`
              : "Send"
      }
      className={cn(
        staged ? "size-12" : "size-10",
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50",
      )}
    >
      {planning ? (
        <Clock size={staged ? 24 : 20} weight="fill" />
      ) : slowLeft > 0 ? (
        <span className="text-[0.75rem] font-bold tabular-nums">
          {slowLeft}
        </span>
      ) : (
        <PaperPlaneRight size={staged ? 24 : 20} weight="fill" />
      )}
    </button>
  );

  // Near the limit and past it: nothing typed or pasted is ever cut off.
  const length = text.trim().length;
  const lengthNote =
    length > CHAT_BODY_MAX_CHARS - 200 ? (
      <p
        aria-live="polite"
        className={cn(
          "m-0 px-2 pt-1 text-right text-[0.7rem] tabular-nums",
          length > CHAT_BODY_MAX_CHARS
            ? "font-semibold text-red-500"
            : "text-(--muted)",
        )}
      >
        {length.toLocaleString("en-IN")} of{" "}
        {CHAT_BODY_MAX_CHARS.toLocaleString("en-IN")} characters
        {length > CHAT_BODY_MAX_CHARS ? ": too long to send, shorten it" : null}
      </p>
    ) : null;
  const slowNote =
    room.slowModeSeconds > 0 && !room.me.canModerate ? (
      <p className="m-0 px-2 pt-1 text-[0.7rem] text-(--muted)">
        Slow mode: one message every {room.slowModeSeconds} s
      </p>
    ) : null;

  return (
    <div
      data-chat-composer=""
      className="relative z-30 border-t border-solid border-(--chat-line) bg-(--chat-panel) px-3 pt-2 pb-[max(0.5rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-2"
    >
      {assistant && !staged && !editing ? (
        <AssistantOptionsBar onError={onError} />
      ) : null}
      {staged ? null : replyBar}
      {assistant && !staged ? (
        <AssistantAttachmentTray
          files={files}
          onRemove={(localId) => {
            const gone = files.find((f) => f.localId === localId);
            if (gone) letGo(gone);
            setFiles((current) => current.filter((f) => f.localId !== localId));
          }}
        />
      ) : null}

      {files.length > 0 && !staged && !assistant && !editing ? (
        <WaitingFiles
          files={files}
          iconButton={iconButton}
          onOpen={() => showSendScreen(true)}
          onDiscard={discardFiles}
        />
      ) : null}

      {staged
        ? createPortal(
            <MediaSendLoader
              files={files}
              quality={quality}
              captionBusy={
                emojiOpen ||
                planning ||
                typedCommand !== null ||
                showEmojiSuggestions ||
                mentionQuery !== null ||
                editing !== null
              }
              caption={
                <div className="relative">
                  {replyBar}
                  {pickers}
                  {speechBar ?? (
                    <div className="flex items-end gap-1">
                      {emojiButton}
                      {messageBox}
                      {speakButton}
                    </div>
                  )}
                  {lengthNote}
                  {slowNote}
                </div>
              }
              sendButton={sendButton}
              onNotice={onError}
              onQualityChange={changeQuality}
              onAddMore={() => mediaInputRef.current?.click()}
              onClear={discardFiles}
              onLeave={() => showSendScreen(false)}
              onReorder={(from, to) =>
                setFiles((current) => {
                  const next = [...current];
                  const [moved] = next.splice(from, 1);
                  if (moved) next.splice(to, 0, moved);
                  return next;
                })
              }
              onRemove={(localId) => {
                const gone = files.find((f) => f.localId === localId);
                if (gone) letGo(gone);
                setFiles((current) =>
                  current.filter((f) => f.localId !== localId),
                );
              }}
            />,
            mediaSlot,
          )
        : pickers}

      {speechBar && !staged ? (
        speechBar
      ) : recorder.starting ? (
        // The press is answered at once; the red dot and the clock, which
        // tell the person to speak, wait for the microphone.
        <div className="flex items-center gap-3 py-1">
          {cancelRecordingButton}
          <p
            role="status"
            className="m-0 min-w-0 flex-1 text-[0.9rem] text-(--muted)"
          >
            Starting the microphone…
          </p>
          {micButton}
        </div>
      ) : recorder.state === "recording" ? (
        <div className="flex items-center gap-3 py-1">
          {cancelRecordingButton}
          <span
            className={cn(
              "size-2.5 rounded-full bg-red-500",
              !recorder.stopped && "animate-pulse",
            )}
            aria-hidden="true"
          />
          <span
            className="text-[0.9rem] text-(--text) tabular-nums"
            aria-live="polite"
          >
            {formatDuration(recorder.elapsedMs)}
          </span>
          {recorder.stopped ? (
            <p
              role="status"
              className="m-0 min-w-0 flex-1 text-[0.8rem] text-(--muted)"
            >
              {recorder.limitReached
                ? `Recording stopped at the ${CHAT_VOICE_MAX_SECONDS / 60} minute limit.`
                : "Recording stopped."}
            </p>
          ) : (
            <div
              className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden"
              aria-hidden="true"
            >
              {recorder.levels.map((level, index) => (
                <span
                  key={index}
                  className="w-[3px] shrink-0 rounded-full bg-(--accent)"
                  style={{ height: `${Math.max(10, level)}%` }}
                />
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (planning) scheduleRef.current?.save();
              else void recorder.stop().then((made) => sendVoice(made));
            }}
            aria-label={
              planning ? "Schedule voice message" : "Send voice message"
            }
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
          >
            {planning ? (
              <Clock size={20} weight="fill" />
            ) : (
              <PaperPlaneRight size={20} weight="fill" />
            )}
          </button>
        </div>
      ) : waitingVoice && !editing && files.length === 0 ? (
        <WaitingVoice
          voice={waitingVoice}
          iconButton={iconButton}
          onDelete={() => chatDraftVoices.delete(waitingVoice)}
          planning={planning}
          onSend={() => {
            if (planning) scheduleRef.current?.save();
            else void sendVoice(waitingVoice);
          }}
        />
      ) : staged ? (
        // Its place is kept, so the messages don't move under the screen.
        <div className="h-10" aria-hidden="true" />
      ) : (
        <div
          className={cn(
            "flex gap-1",
            isLongText ? "flex-wrap items-center" : "items-end",
          )}
        >
          <div
            className={cn("flex items-end gap-1", isLongText ? "order-2" : "")}
          >
            {onSendFirst ? null : (
              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) void preloadMediaScreen().catch(() => {});
                }}
              >
                <DropdownMenuTrigger className={iconButton} aria-label="Attach">
                  <Plus size={24} />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="start"
                  className="w-60 min-w-0 p-1.5"
                >
                  {(
                    [
                      [
                        "Photos & videos",
                        Images,
                        "bg-[#007bfc]",
                        mediaInputRef,
                      ],
                      ["Document", FileText, "bg-[#7f66ff]", documentInputRef],
                      ["Camera", Camera, "bg-[#ff2e74]", cameraInputRef],
                      ["Audio", MusicNotes, "bg-[#ff7a1a]", audioInputRef],
                    ] as const
                  ).map(([label, Icon, tone, inputRef]) => (
                    <DropdownMenuItem
                      key={label}
                      onClick={() => inputRef.current?.click()}
                      className="gap-3 py-2"
                    >
                      <span
                        className={cn(
                          "flex size-8 items-center justify-center rounded-full text-white",
                          tone,
                        )}
                        aria-hidden="true"
                      >
                        <Icon size={17} weight="fill" />
                      </span>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {emojiButton}
          </div>
          {messageBox}
          <div
            className={cn("flex items-end", isLongText && "order-3 ml-auto")}
          >
            {speakButton}
            {showSend ? (
              <>
                {/* A long message has the row under it to itself: a voice
                    message can still be recorded, and the text stays. */}
                {(isLongText || (planning && !text.trim())) && canRecord
                  ? micButton
                  : null}
                {sendButton}
              </>
            ) : (
              micButton
            )}
          </div>
        </div>
      )}

      {staged ? null : lengthNote}
      {staged ? null : slowNote}

      {askCancel && recording ? (
        <CancelRecordingDialog
          onClose={keepRecording}
          onCancelRecording={cancelRecordingAndGoBack}
        />
      ) : null}

      <input
        ref={mediaInputRef}
        type="file"
        accept={MEDIA_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*,video/*"
        capture="environment"
        hidden
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept={(CHAT_UPLOAD_MIME_TYPES.audio as readonly string[]).join(",")}
        multiple
        hidden
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <input
        ref={documentInputRef}
        type="file"
        accept={DOCUMENT_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])], true);
          event.target.value = "";
        }}
      />
    </div>
  );
});

function MentionOption({
  name,
  note,
  onPick,
}: {
  name: string;
  note?: string | undefined;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[0.88rem] text-(--text) hover:bg-(--chat-hover)"
    >
      <span className="font-semibold">@{name}</span>
      {note ? (
        <span className="text-[0.75rem] text-(--muted)">{note}</span>
      ) : null}
    </button>
  );
}
