/** A word the assistant understands at the start of a message. */
export interface AssistantCommand {
  /** What goes in the message box ("fix: ", "stop"). */
  insert: string;
  /** The word people type or see ("fix", "stop"). */
  word: string;
  label: string;
  hint: string;
}

/** Kinds of request: each starts a new piece of work. */
export const JOB_TYPES: readonly AssistantCommand[] = [
  {
    insert: "fix: ",
    word: "fix",
    label: "Fix a bug",
    hint: "with screenshots, a recording or a log",
  },
  {
    insert: "build: ",
    word: "build",
    label: "Build something",
    hint: "Claude posts a plan first",
  },
  {
    insert: "research: ",
    word: "research",
    label: "Research",
    hint: "a written report back here",
  },
  {
    insert: "ask: ",
    word: "ask",
    label: "Ask a question",
    hint: "about our code or product",
  },
  {
    insert: "review: ",
    word: "review",
    label: "Review a pull request",
    hint: "give its number or link",
  },
];

/** Words that act on the work already running. */
export const CONTROL_COMMANDS: readonly AssistantCommand[] = [
  {
    insert: "stop",
    word: "stop",
    label: "Stop",
    hint: "stop the work in progress",
  },
  {
    insert: "status",
    word: "status",
    label: "Status",
    hint: "what Claude is doing now",
  },
  {
    insert: "retry",
    word: "retry",
    label: "Try again",
    hint: "run the last request again",
  },
  {
    insert: "help",
    word: "help",
    label: "Help",
    hint: "what Claude can do",
  },
];

const ALL = [...JOB_TYPES, ...CONTROL_COMMANDS];

/**
 * The commands to offer for what is in the message box: everything after
 * "/", or those starting with a single word being typed ("fi" → fix).
 * Nothing once the message has more than that first word.
 */
export function matchAssistantCommands(
  text: string,
): readonly AssistantCommand[] {
  const slash = /^\/([a-z]*)$/iu.exec(text);
  if (slash) {
    const typed = slash[1]!.toLowerCase();
    return ALL.filter(
      (command) =>
        command.word.startsWith(typed) ||
        command.label.toLowerCase().includes(typed),
    );
  }
  const word = /^([a-z]{1,9})$/iu.exec(text);
  if (!word) return [];
  const typed = word[1]!.toLowerCase();
  return ALL.filter(
    (command) => command.word.startsWith(typed) && command.word !== typed,
  );
}
