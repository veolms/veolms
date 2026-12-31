import {
  VEO_AGENT_LIMITS,
  type SupportTicketCategory,
  type TaskCategory,
  type TaskPerson,
  type VeoAgentQuestion,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import type { SupportService } from "../support/support.service.ts";
import { indiaClock } from "../tasks/tasks.dates.ts";
import type { TasksService } from "../tasks/tasks.service.ts";
import {
  assigneeAnswered,
  assigneeIn,
  type Assignee,
} from "./veo-agent.assignee.ts";
import type { StoredAsk, StoredTask } from "./veo-agent.cards.ts";
import { MAX_QUESTIONS } from "./veo-agent.clarity.ts";
import { dayLabel, dueDayIn, type DueDay } from "./veo-agent.dates.ts";
import type { Understanding } from "./veo-agent.decisions.ts";
import {
  makeTitle,
  withoutCommand,
  withoutIntro,
  withoutSpan,
} from "./veo-agent.text.ts";

/** Whose area each kind of work is, when a task names nobody. */
export const TASK_AREAS: Record<TaskCategory, SupportTicketCategory> = {
  bug: "bug",
  video: "video",
  content: "content",
  course: "content",
  payments: "payment",
  marketing: "other",
  operations: "other",
  other: "other",
};

/** What the person already said with a button or an answer. */
export interface Chosen {
  /** "area": whoever owns the area. Null: nobody yet. */
  assignee?: TaskPerson | null | "area";
  dueOn?: string | null;
}

export interface TaskWords {
  userId: string;
  isTeam: boolean;
  self: TaskPerson;
  directory: TaskPerson[];
  text: string;
  preamble: string;
  itemIndex: number;
  /** Files that come along. */
  files: number;
  fallbackTitle: string;
}

export interface TaskReading {
  /** Questions they were asked about this request so far. */
  asked: number;
  chosen?: Chosen | undefined;
  /** Chosen before the words were edited: used where they are still unclear. */
  before?: Chosen | undefined;
  /** What they wrote back to the question about the person or the day. */
  answer?: { awaiting: "assignee" | "due_date"; text: string } | undefined;
}

type Planned =
  | { type: "draft"; draft: StoredTask }
  | { type: "ask"; ask: StoredAsk; question: VeoAgentQuestion };

const NO_DATE = /\b(?:no\s+(?:date|deadline|due)|none|nothing|any\s?time)\b/i;

/** Whether what they wrote answers a question about who or when. */
export function answersTask(
  awaiting: "assignee" | "due_date",
  words: string,
  directory: readonly TaskPerson[],
  selfId: string,
  today: string,
): boolean {
  if (awaiting === "assignee") {
    return assigneeAnswered(words, directory, selfId).kind !== "none";
  }
  return (
    words.length <= 60 &&
    (NO_DATE.test(words) || dueDayIn(words, today).kind !== "none")
  );
}

export const peopleQuestion = (
  text: string,
  people: readonly TaskPerson[],
  { self = true, area = false } = {},
): VeoAgentQuestion => ({
  text,
  options: [
    ...people.slice(0, area ? 5 : 6).map((person) => ({
      id: person.id,
      label: person.name,
      hint: person.username ? `@${person.username}` : null,
    })),
    ...(self ? [{ id: "me", label: "Me", hint: null }] : []),
    ...(area ? [{ id: "area", label: "The area's owner", hint: null }] : []),
    { id: "nobody", label: "Nobody yet", hint: null },
  ].slice(0, 8),
});

const whoText = (found: Extract<Assignee, { kind: "ask" | "unknown" }>) => {
  if (found.kind === "unknown") {
    return `I couldn't find "${found.name}" on the team. Who should get this?`;
  }
  if (found.why === "shared") return `Which ${found.span} do you mean?`;
  const [only] = found.people;
  return found.why === "close" && found.people.length === 1
    ? `Is this for ${only!.name}?`
    : "Who should do this?";
};

const dueQuestion = (
  days: readonly string[],
  today: string,
): VeoAgentQuestion => ({
  text:
    days.length > 0
      ? "When is it due?"
      : "I couldn't tell the due date. When is it due?",
  options: [
    ...days.map((day) => ({
      id: day,
      label: dayLabel(day, today),
      hint: null,
    })),
    { id: "no_date", label: "No date", hint: null },
  ],
});

/** From a team member's words to a task draft, or a question first. */
export function createTaskPlanner({
  tasks,
  support,
  now,
}: {
  tasks: TasksService;
  support: SupportService;
  now: () => Date;
}) {
  /** The area's owners who are there and may be given tasks, else its backup. */
  async function peopleOf(
    database: DatabaseExecutor | null,
    area: SupportTicketCategory,
    directory: readonly TaskPerson[],
  ) {
    const people = (await support.areaPeople(area, database)).filter(({ id }) =>
      directory.some((one) => one.id === id),
    );
    const owners = people.filter(({ backup }) => !backup);
    return {
      ids: (owners.length > 0 ? owners : people).map(({ id }) => id),
      backup: owners.length === 0,
    };
  }

  /** Who gets work of this kind when nobody is named. */
  async function ownerOf(
    category: TaskCategory,
    directory: readonly TaskPerson[],
  ): Promise<Pick<StoredTask, "assignee" | "auto">> {
    const area = TASK_AREAS[category];
    const { ids, backup } = await peopleOf(null, area, directory);
    const id = await tasks.leastBusy(ids);
    const assignee = directory.find((one) => one.id === id) ?? null;
    return { assignee, auto: { area, backup: assignee !== null && backup } };
  }

  /**
   * Whether the person on the card still is who the area's work goes to.
   * Another one being less busy by now changes nothing.
   */
  async function stillOwner(
    database: DatabaseExecutor,
    draft: StoredTask,
    directory: readonly TaskPerson[],
  ): Promise<boolean> {
    if (!draft.auto) return true;
    const { ids } = await peopleOf(database, draft.auto.area, directory);
    return draft.assignee ? ids.includes(draft.assignee.id) : ids.length === 0;
  }

  const similar = async (
    userId: string,
    assignee: TaskPerson | null,
    title: string,
  ): Promise<StoredTask["duplicate"]> =>
    await tasks
      .similarOpen(userId, assignee?.id ?? null, title)
      .then((found) =>
        found
          ? { id: found.id, title: found.title, path: `/tasks/${found.id}` }
          : null,
      )
      .catch(() => null);

  async function plan(
    words: TaskWords,
    u: Understanding,
    { asked, chosen = {}, before = {}, answer }: TaskReading,
  ): Promise<Planned> {
    const { userId, directory, self } = words;
    const report = u.report === true;
    const full = words.preamble
      ? `${words.preamble}\n${words.text}`
      : words.text;
    const picked: Chosen = { ...chosen };
    const unsure: StoredTask["unsure"] = [...u.unsure];
    const ask = (
      awaiting: "assignee" | "assignee_name" | "due_date",
      question: VeoAgentQuestion,
      people: TaskPerson[] = [],
    ): Planned => ({
      type: "ask",
      ask: {
        kind: "ask",
        awaiting,
        understanding: u,
        itemText: words.text,
        preamble: words.preamble,
        itemIndex: words.itemIndex,
        people,
        questionsAsked: asked + 1,
        ...(Object.keys(picked).length > 0 ? { chosen: picked } : {}),
      },
      question,
    });

    const named = assigneeIn(full, directory, userId, { report });
    if (picked.assignee === undefined) {
      const found =
        answer?.awaiting === "assignee"
          ? assigneeAnswered(answer.text, directory, userId)
          : named;
      if (found.kind === "one") picked.assignee = found.person;
      else if (found.kind === "self") picked.assignee = self;
      else if (found.kind === "nobody") picked.assignee = null;
      else if (found.kind === "none") picked.assignee = "area";
      else {
        const people = found.kind === "ask" ? found.people.slice(0, 8) : [];
        const earlier = before.assignee;
        if (
          earlier !== undefined &&
          (earlier === null ||
            earlier === "area" ||
            found.kind === "unknown" ||
            people.some((one) => one.id === earlier.id))
        ) {
          picked.assignee = earlier;
        } else if (asked >= MAX_QUESTIONS) {
          // Nobody is guessed: they see that it is open.
          picked.assignee = null;
          unsure.push("assignee");
        } else {
          return ask(
            found.kind === "unknown" ? "assignee_name" : "assignee",
            peopleQuestion(whoText(found), people, {
              self: found.kind === "unknown" || found.why !== "shared",
              area: found.kind === "ask" && found.why === "maybe",
            }),
            people,
          );
        }
      }
    }

    if (picked.dueOn === undefined) {
      const today = indiaClock(now()).date;
      const due: DueDay =
        answer?.awaiting === "due_date"
          ? dueDayIn(answer.text, today)
          : dueDayIn(full, today, { report });
      if (due.kind === "on") {
        picked.dueOn = due.day;
        if (due.check) unsure.push("dueOn");
      } else if (due.kind === "none") picked.dueOn = null;
      else if (
        before.dueOn !== undefined &&
        (before.dueOn === null || due.days.includes(before.dueOn))
      ) {
        picked.dueOn = before.dueOn;
      } else if (asked >= MAX_QUESTIONS) {
        picked.dueOn = null;
        unsure.push("dueOn");
      } else {
        return ask("due_date", dueQuestion(due.days, today));
      }
    }

    let cleaned = withoutCommand(withoutIntro(words.text));
    if (named.kind === "one") cleaned = withoutSpan(cleaned, named.span);
    else if (named.kind === "ask" && named.why !== "maybe") {
      cleaned = withoutSpan(cleaned, named.span);
    } else if (named.kind === "unknown") {
      cleaned = withoutSpan(cleaned, named.name);
    } else if (named.kind === "self") {
      cleaned = cleaned.replace(
        /^(?:remind\s+)?(?:me|myself)\b[\s:,-]*(?:to\s+|about\s+)?/i,
        "",
      );
    }
    const title = makeTitle(cleaned) || words.fallbackTitle;
    const owner =
      picked.assignee === "area"
        ? await ownerOf(u.taskCategory, directory)
        : { assignee: picked.assignee ?? null };
    return {
      type: "draft",
      draft: {
        kind: "task",
        title,
        description: withoutIntro(full)
          .trim()
          .slice(0, VEO_AGENT_LIMITS.textMax),
        ...owner,
        category: u.taskCategory,
        priority: u.priority,
        dueOn: picked.dueOn,
        unsure,
        duplicate: await similar(userId, owner.assignee, title),
        withFiles: words.files > 0,
        attachmentCount: words.files,
        chosen: picked,
        ...(report ? { report } : {}),
      },
    };
  }

  return { plan, ownerOf, stillOwner, similar };
}

export type TaskPlanner = ReturnType<typeof createTaskPlanner>;
