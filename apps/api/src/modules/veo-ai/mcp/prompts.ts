import type { Prompt } from "@modelcontextprotocol/sdk/types.js";

const LESSON = {
  name: "lesson",
  description: "The lesson's title, and its course if several share it.",
  required: true,
};
const COURSE = {
  name: "course",
  description: "The course's title.",
  required: true,
};

const writeFor = (what: string, kind: "note" | "quiz" | "lab") =>
  `Write ${what} for the lesson named below.
1. Find the lesson with list_my_courses and get_course_outline.
2. Read all of get_lecture_material: the lecture's own words are the source of truth. With no transcript, say so and ask before you go on.
3. Read get_confusion_summary: it only tells you what to stress.
4. Read get_house_standard for "${kind}", then write. Give each part the time in the video it comes from.
5. Run check_draft (action "${kind}") and fix what it names.
6. Show me the result. After my yes, save it with save_draft (action "${kind}").`;

const PROMPTS = [
  {
    name: "write_notes",
    title: "Write notes for a lecture",
    arguments: [LESSON],
    text: writeFor("notes", "note"),
  },
  {
    name: "write_quiz",
    title: "Write a quiz for a lecture",
    arguments: [LESSON],
    text: writeFor("a quiz", "quiz"),
  },
  {
    name: "write_lab",
    title: "Write a lab",
    arguments: [LESSON],
    text: writeFor("a coding lab", "lab"),
  },
  {
    name: "plan_course",
    title: "Plan a course",
    arguments: [
      {
        name: "topic",
        description: "What the course teaches, and to whom.",
        required: true,
      },
    ],
    text: `Plan a course on the topic below.
1. Look at list_my_courses, so the plan does not repeat a course I have.
2. Propose sections and lessons in order, with one line on what each teaches. Ask me what is unclear.
3. After my yes, build it as a draft with courses_change: the course, its sections, then its lessons.`,
  },
  {
    name: "check_course",
    title: "Check my course before publishing",
    arguments: [COURSE],
    text: `Check the course named below before it is published. Change nothing.
1. Find it with list_my_courses, then read get_course_outline.
2. Read courses_read, actions "check_before_publish" and "public_page".
3. Tell me what stops publishing, then what learners would miss, most important first.`,
  },
  {
    name: "weekly_look",
    title: "Weekly look at my courses",
    arguments: [],
    text: `Take a weekly look at my courses. Change nothing.
1. Read list_my_courses, and get_course_outline of the published ones.
2. For the lessons with the most to say, read get_confusion_summary.
3. Tell me in a few plain lines what learners find confusing and the three things most worth doing next.`,
  },
] as const;

/** Ready-made requests the apps show; the same steps are in the guide. */
export const MCP_PROMPTS: Prompt[] = PROMPTS.map(
  ({ name, title, arguments: args }) => ({
    name,
    title,
    description: title,
    arguments: [...args],
  }),
);

export function promptText(
  name: string,
  values: Readonly<Record<string, string>>,
): string | undefined {
  const prompt = PROMPTS.find((one) => one.name === name);
  if (!prompt) return undefined;
  const given = prompt.arguments.flatMap((one) =>
    values[one.name] ? [`${one.name}: ${values[one.name]}`] : [],
  );
  return [prompt.text, ...given].join("\n\n");
}
