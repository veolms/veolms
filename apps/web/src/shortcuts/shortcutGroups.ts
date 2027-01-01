/**
 * Every keyboard shortcut a learner can use, in one place. Keys of one press
 * are joined by "+", other ways to do the same by "|". "Mod" is Ctrl, or ⌘ on
 * a Mac; "Ctrl" stays Ctrl; "Hold" is a word, not a key.
 *
 * The coding page and the live class window list their own keys too
 * (ShortcutsPanel.tsx, LiveDialogs.tsx): change a key there and here.
 */
export type ShortcutPlace = "lesson" | "quiz" | "chat" | "coding";
type GroupId = ShortcutPlace | "live" | "everywhere";

export interface ShortcutGroup {
  id: GroupId;
  title: string;
  items: readonly (readonly [what: string, keys: string])[];
}

// Settings > Advanced decides whether the video takes the bare number keys.
const lessonKeys = (numbersSeekVideo: boolean): ShortcutGroup => ({
  id: "lesson",
  title: "In a lesson",
  items: [
    ["Play or pause", "Space|K"],
    ["Faster while you hold it", "Hold+Space"],
    ["Back or forward (your own step)", "←|→"],
    ["Back or forward 10 seconds", "J|L"],
    ["Jump to a part of the video", numbersSeekVideo ? "0 – 9" : "Alt+0 – 9"],
    ["Start or end of the video", "Home|End"],
    ["Slower or faster", "Shift+<|Shift+>"],
    ["Volume up or down", "↑|↓"],
    ["Sound on or off", "M"],
    ["Captions", "C"],
    ["Chapters", "Shift+C"],
    ["Full screen", "F"],
    ["Small player", "I"],
    ["Previous or next lesson", "Shift+P|Shift+N"],
    ["Lesson list", "Mod+Alt+B"],
    ["Hide or show the video", "Alt+V"],
  ],
});

const chat: ShortcutGroup = {
  id: "chat",
  title: "In Chats",
  items: [
    ["New chat", "Mod+Alt+N"],
    ["Search chats", "/"],
    ["Previous or next chat", "Alt+↑|Alt+↓"],
    ["Chat info", "Mod+Alt+P"],
    ["Archive chat", "Mod+Alt+E"],
    ["Mute chat", "Mod+Alt+Shift+M"],
    ["Pin chat", "Mod+Alt+Shift+P"],
    ["Edit your last message (empty box)", "↑"],
    ["Send", "Enter"],
    ["New line", "Shift+Enter"],
    ["Close reply, panel or chat", "Esc"],
  ],
};

const quiz: ShortcutGroup = {
  id: "quiz",
  title: "In a quiz",
  items: [
    ["Choose an answer", "1 – 9|A – I"],
    ["Previous or next question", "←|→"],
    ["Next question, or submit the last one", "Enter"],
  ],
};

const coding: ShortcutGroup = {
  id: "coding",
  title: "In coding practice",
  items: [
    ["Run the examples", "Mod+'"],
    ["Submit", "Mod+Enter"],
    ["Comment lines", "Mod+/"],
    ["Find", "Mod+F"],
    ["Show suggestions", "Ctrl+Space"],
  ],
};

const live: ShortcutGroup = {
  id: "live",
  title: "In a live class",
  items: [
    ["Microphone on or off", "Mod+D"],
    ["Camera on or off", "Mod+E"],
    ["Raise or lower your hand", "Mod+Alt+H"],
    ["Chat", "Mod+Alt+C"],
    ["People", "Mod+Alt+P"],
  ],
};

const everywhere = (
  menuNeedsAlt: boolean,
  onCodingPage: boolean,
): ShortcutGroup => ({
  id: "everywhere",
  // The coding page fills the screen and keeps some of these to itself.
  title: onCodingPage ? "On other pages" : "On every page",
  items: [
    ["Search", "Mod+K"],
    // A lesson video and a quiz take the bare number keys.
    ["Open a page from the menu", menuNeedsAlt ? "Alt+1 – 9" : "1 – 9"],
    ["Previous or next page in the menu", "Ctrl+↑|Ctrl+↓"],
    ["Side menu", "Mod+B"],
    ["Light or dark", "Shift+D"],
    ["Settings", "Mod+,"],
    ["Whole app full screen", "F11"],
    ["This list", "Shift+?"],
  ],
});

/** The part of the app an address belongs to, when it has keys of its own. */
export function shortcutPlaceOf(
  pathname: string,
  search: string,
): ShortcutPlace | null {
  if (/^\/chat(\/|$)/u.test(pathname)) return "chat";
  if (/^\/quizzes\/attempt\//u.test(pathname)) return "quiz";
  if (/^\/practice\/[^/]+\/[^/]+/u.test(pathname)) return "coding";
  if (/^\/learn\//u.test(pathname)) {
    return new URLSearchParams(search).get("view") === "quiz"
      ? "quiz"
      : "lesson";
  }
  return null;
}

/**
 * The two columns of the list: the keys of the page you are on first, those
 * of every page at the top of the other column, the rest in about equal
 * lengths under them.
 */
export function shortcutColumns(
  place: ShortcutPlace | null,
  menuNeedsAlt: boolean,
  numbersSeekVideo: boolean,
): readonly [readonly ShortcutGroup[], readonly ShortcutGroup[]] {
  const every = everywhere(menuNeedsAlt, place === "coding");
  const lesson = lessonKeys(numbersSeekVideo);
  switch (place) {
    case "chat":
      return [
        [chat, quiz, coding],
        [every, lesson, live],
      ];
    case "lesson":
      return [
        [lesson, coding, live],
        [every, quiz, chat],
      ];
    case "quiz":
      return [
        [quiz, lesson, live],
        [every, chat, coding],
      ];
    case "coding":
      return [
        [coding, lesson, quiz],
        [every, chat, live],
      ];
    case null:
      return [
        [every, lesson],
        [chat, quiz, coding, live],
      ];
  }
}
