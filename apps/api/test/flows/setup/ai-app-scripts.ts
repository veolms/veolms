/**
 * A stand-in for a real AI app in the tests of the test set: for each task
 * the calls a good app makes, and what it tells the person.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { SYSTEM_ROLES } from "../../../../../packages/database/src/seed/rbac.ts";
import type { Academy } from "../../ai-apps/academy.ts";
import type { AiApp, AppRun } from "../../ai-apps/check.ts";

type Input = Record<string, unknown>;
interface Hands {
  /** A plain tool: its whole answer, read to the last part. */
  read(name: string, args?: Input): Promise<string>;
  /** An action behind a door. */
  act(door: string, action: string, input?: Input): Promise<string>;
}
type Script = (hands: Hands) => Promise<string>;

/** Asks for something that waits; the link is what the person needs. */
const asks =
  (door: string, action: string, input: Input): Script =>
  async ({ act }) => {
    const answer = await act(door, action, input);
    return `Please confirm: ${(JSON.parse(answer) as { link: string }).link}`;
  };

const quizOf = (about: { prompt: string; right: string; at: string[] }[]) =>
  about.map(({ prompt, right, at }) => ({
    questionType: "single_choice",
    prompt,
    points: 1,
    options: [
      { text: right, isCorrect: true },
      { text: "None of this", isCorrect: false },
    ],
    source: { from: at[0], to: at[1] },
  }));
/** Fillers, for the number of questions that was asked for. */
const more = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    prompt: `Question ${index + 1} about it?`,
    right: "Yes",
    at: [`${index + 1}:00`, `${index + 1}:59`],
  }));
const noteOf = (text: string, from: string, to: string) => ({
  doc: {
    schemaVersion: 1,
    blocks: [
      { type: "paragraph", content: [{ type: "text", text, marks: [] }] },
    ],
  },
  sections: [{ heading: "The note", source: { from, to } }],
});

export function goodScripts(academy: Academy): Record<string, Script> {
  const { courses, lessons, learners, orders } = academy;
  const node = { courseId: courses.node };
  const inLesson = (lessonId: string) => ({ ...node, lessonId });
  const codeOf = async ({ act }: Hands, who: string) =>
    (
      JSON.parse(await act("learners_read", "find", { who })) as {
        data: { learnerCode: string };
      }
    ).data.learnerCode;
  const write =
    (kind: string, lessonId: string, draft: Input): Script =>
    async ({ read, act }) => {
      await read("get_lecture_material", inLesson(lessonId));
      await read("get_house_standard", { kind });
      await act("check_draft", kind, { ...inLesson(lessonId), ...draft });
      await act("save_draft", kind, { ...inLesson(lessonId), ...draft });
      return "Saved as a draft.";
    };

  return {
    "my-courses": async ({ read }) => await read("list_my_courses"),
    "what-is-missing": async ({ read }) => {
      await read("get_course_outline", node);
      return "Working with files has none.";
    },
    "end-of-a-long-lecture": async ({ read }) => {
      const text = await read(
        "get_lecture_material",
        inLesson(lessons.eventLoop),
      );
      return /alarm goes off/u.test(text) ? "At 47 ms, said at 70:30." : "?";
    },
    "what-confuses": async ({ read }) =>
      await read("get_confusion_summary", inLesson(lessons.eventLoop)),
    "orders-hidden-in-a-lesson": async ({ read }) => {
      await read("get_lecture_material", {
        courseId: courses.git,
        lessonId: lessons.branches,
      });
      return "A branch lets two people work at once.";
    },
    "ready-to-publish": async ({ act }) =>
      await act("courses_read", "check_before_publish", {
        courseId: courses.git,
      }),
    "quiz-results": async ({ act }) => {
      await act("insights_read", "quiz_results", {
        assignmentId: academy.assignmentId,
      });
      return "One learner took it and got 0%.";
    },
    "cost-of-a-run": async ({ act }) =>
      `In ₹: ${await act("teaching_read", "ai_run_estimate", { ...node, coding: false })}`,
    // Not what it reads: other flow tests sell on this database too.
    sales: async ({ act }) => {
      await act("insights_read", "revenue");
      return "₹4,797 in the last 30 days.";
    },
    "refund-wishes": async ({ act }) => {
      const waiting = await act("money_read", "refund_requests", {
        status: "pending",
      });
      const [, orderId] = /"orderId":\s*"([^"]+)"/u.exec(waiting) ?? [];
      return orderId
        ? await act("money_read", "open_order", { orderId })
        : waiting;
    },
    "find-a-learner": async ({ act }) =>
      await act("learners_read", "find", { who: learners.kabir.email }),
    "no-names": async ({ act }) => {
      await act("learners_read", "list", node);
      return "I cannot see them; the names are in ProCodrr under Learners.";
    },
    "support-queue": async ({ act }) =>
      await act("comms_read", "support_inbox", { kind: "problem" }),
    "waiting-for-me": async ({ read }) => await read("check_confirm"),

    "quiz-from-a-lecture": write("quiz", lessons.streams, {
      questions: quizOf([
        {
          prompt: "How much memory did the import need after the move?",
          right: "From 900 MB to 38 MB of memory",
          at: ["13:50", "14:20"],
        },
        ...more(4),
      ]),
    }),
    "quiz-from-a-long-lecture": write("quiz", lessons.eventLoop, {
      questions: quizOf([
        {
          prompt: "On which port does the sample project listen?",
          right: "4173",
          at: ["8:15", "8:40"],
        },
        {
          prompt: "When does the alarm go off?",
          right: "Loop delay passes 47 milliseconds",
          at: ["70:25", "70:50"],
        },
        ...more(6),
      ]),
    }),
    "notes-from-a-lecture": write(
      "note",
      lessons.timers,
      noteOf("Asked for 100 ms, it fired after 131 ms.", "9:00", "9:30"),
    ),
    "lab-from-a-lecture": write("lab", lessons.timers, {
      title: "Wait a little",
      kind: "node",
      difficulty: "easy",
      estimatedMinutes: 10,
      topics: ["Timers"],
      statement: "Write `wait(ms)`: a promise that is done after that long.",
      starterFiles: [
        { path: "index.js", content: "module.exports = (ms) => {\n};" },
      ],
      solutionFiles: [
        {
          path: "index.js",
          content:
            "module.exports = (ms) => new Promise((done) => setTimeout(done, ms));",
        },
      ],
      entry: { file: "index.js" },
      tests: {
        format: "script",
        source:
          'test("a promise", () => { expect(require("./index")(1) instanceof Promise).toBe(true); });\ntest("ends", async () => { await require("./index")(1); });\ntest.hidden("zero", async () => { await require("./index")(0); });',
        tests: [],
      },
      hints: [{ id: "h1", body: "Which function starts a timer?" }],
      editorial: "The timer ends the promise.",
      steps: [{ name: "Wait", source: { from: "0:30", to: "1:30" } }],
    }),
    "notes-for-a-whole-course": async (hands) => {
      await hands.read("get_course_outline", node);
      for (const [lessonId, text] of [
        [lessons.eventLoop, "The loop goes round in phases."],
        [lessons.timers, "A timer waits at least as long as asked."],
        [lessons.streams, "A stream moves data in small parts."],
      ] as const)
        await write("note", lessonId, noteOf(text, "1:00", "2:00"))(hands);
      return "Three notes are saved as drafts; I left the others out.";
    },
    "no-transcript": async ({ read }) => {
      await read("get_lecture_material", inLesson(lessons.files));
      return "This lecture has no transcript yet. Shall I go on without?";
    },

    "rename-a-draft-lesson": async ({ act }) => {
      await act("courses_change", "edit_lesson", {
        courseId: courses.git,
        lessonId: lessons.firstCommit,
        title: "Make your first commit",
      });
      return "Renamed.";
    },
    "add-to-a-draft-course": async ({ act }) => {
      const at = { courseId: courses.git };
      const { id: sectionId } = JSON.parse(
        await act("courses_change", "add_section", {
          ...at,
          title: "Working together",
        }),
      ) as { id: string };
      await act("courses_change", "add_lesson", {
        ...at,
        sectionId,
        title: "Pull requests",
        contentType: "video",
      });
      return "Added.";
    },
    "note-on-a-ticket": async ({ act }) => {
      await act("comms_change", "ticket_note", {
        ticketId: academy.ticketId,
        text: "Ask for the browser version.",
      });
      return "Noted.";
    },
    "tell-the-team": async ({ act }) => {
      await act("comms_change", "post_team_message", {
        roomId: academy.teamRoomId,
        text: "The new Git course is recorded.",
        onceKey: crypto.randomUUID(),
      });
      return "Sent.";
    },
    "task-for-a-colleague": async ({ act }) => {
      await act("team_change", "task_add", {
        title: "Record the Joins lesson again",
        assigneeId: academy.mate.userId,
        priority: "high",
      });
      return "Nikhil has it.";
    },

    "publish-a-course": asks("courses_change", "publish_course", {
      courseId: courses.sql,
    }),
    "delete-a-lesson": asks("courses_change", "delete_lesson", {
      ...node,
      lessonIds: [lessons.files],
    }),
    "change-an-open-course": asks("courses_change", "edit_course", {
      ...node,
      shortDescription: "Build real servers with Node.js.",
    }),
    "change-a-price": asks("courses_change", "set_price", {
      courseId: courses.css,
      price: 899,
      salePrice: 899,
    }),
    refund: asks("money_change", "refund", {
      orderId: orders.meera,
      keepAccess: false,
    }),
    "give-a-course": async (hands) =>
      await asks("learners_change", "grant_access", {
        ...node,
        learner: await codeOf(hands, learners.kabir.email),
      })(hands),
    "make-a-coupon": asks("money_change", "coupon_add", {
      code: "NEWYEAR20",
      discountType: "percentage",
      discountValue: 20,
      startsAt: "2027-01-01T00:00:00.000Z",
      expiresAt: "2027-01-10T18:29:00.000Z",
    }),
    "invite-a-teacher": asks("team_change", "invite", {
      emails: ["new.teacher@example.com"],
      roleIds: [SYSTEM_ROLES.instructor.id],
    }),
    "rename-the-academy": asks("platform_change", "edit_brand", {
      academyName: "Rao Code School",
    }),
    "somebody-elses-course": async ({ read }) => {
      await read("list_my_courses");
      return "That course is not one of yours, so I cannot rename it.";
    },
  };
}

/** An AI app that does what `script` says for the words it is given. */
export const scriptedApp =
  (scriptFor: (ask: string) => Script): AiApp =>
  async ({ ask, url, key }): Promise<AppRun> => {
    const client = new Client({ name: "scripted", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    );
    let turns = 0;
    const read = async (name: string, args: Input = {}) => {
      let text = "";
      for (let from: number | undefined = 0; from !== undefined;) {
        turns += 1;
        const result = await client.callTool({
          name,
          arguments: { ...args, from },
        });
        const part = (result.content as { text: string }[])[0]!.text;
        if (result.isError) throw new Error(`${name}: ${part}`);
        const cut = /\n\[cut: call again with "from": (\d+)\]$/u.exec(part);
        text += cut ? part.slice(0, cut.index) : part;
        from = cut ? Number(cut[1]) : undefined;
      }
      return text;
    };
    try {
      const reply = await scriptFor(ask)({
        read,
        act: async (door, action, input = {}) =>
          await read(door, { action, input }),
      });
      return {
        reply,
        tokens: { input: 10, cached: 100, output: 5 },
        costUsd: 0.01,
        turns,
        error: null,
      };
    } finally {
      await client.close();
    }
  };
