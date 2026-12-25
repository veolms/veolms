/** The lectures of the benchmark: made-up ones, or real ones in a folder. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { clearAllCaches } from "@veolms/api-core";
import { z } from "zod";

import { vttToLines } from "../../../src/modules/veo-ai/context/transcript.ts";
import type { FlowApp } from "../../flows/setup/flow-app.ts";
import { createCourse } from "../../flows/setup/flow-courses.ts";
import { CONFUSING, spoken } from "../academy.ts";
import { INSTALL, THANKS, WELCOME, type Lecture } from "../lectures.ts";
import { addConfusion, addTranscript, type Confusing } from "../seed.ts";

export interface BenchCase {
  id: string;
  /** The title of its course. */
  course: string;
  title: string;
  /** What the creator wrote about the lecture. */
  notes: string;
  /** False: a welcome, a setup, a goodbye. Leaving it out is right. */
  worthADraft: boolean;
  confusing: Confusing[];
  /** By where they come from, like `whisper`; the first counts for A and B. */
  transcripts: Record<string, Lecture>;
}

/** Made up, until there are real lectures. */
export const sampleCases = (): BenchCase[] =>
  SAMPLES.map((one) => ({ course: "Node.js from the Ground Up", ...one }));
const SAMPLES: Omit<BenchCase, "course">[] = [
  {
    id: "welcome",
    title: WELCOME.title,
    notes: "Hello and welcome! What this course is about.",
    worthADraft: false,
    confusing: [],
    transcripts: { sample: WELCOME },
  },
  {
    id: "install",
    title: INSTALL.title,
    notes: "Download the LTS version and run the installer.",
    worthADraft: false,
    confusing: [],
    transcripts: { sample: INSTALL },
  },
  {
    id: "event-loop",
    title: "The event loop",
    notes:
      "How Node.js does many things with one thread: the call stack, libuv, the phases of the loop, setTimeout and setImmediate, process.nextTick and promises, what blocks the loop, and how to measure it.",
    worthADraft: true,
    confusing: CONFUSING,
    transcripts: { sample: spoken("The event loop", "event-loop.txt") },
  },
  {
    id: "timers",
    title: "Timers",
    notes:
      "setTimeout, setInterval, how to clear them, unref, and timers/promises. A timer is a minimum, not a promise.",
    worthADraft: true,
    confusing: [
      {
        concept: "The delay of setTimeout",
        confuses: "They think the callback runs exactly after the delay.",
        comments: 6,
        wrongShare: 0.4,
      },
    ],
    transcripts: { sample: spoken("Timers", "timers.txt") },
  },
  {
    id: "streams",
    title: "Streams and backpressure",
    notes:
      "Readable and writable streams, highWaterMark, what it means when write() returns false, drain, and why pipeline is better than pipe. With a CSV import as example.",
    worthADraft: true,
    confusing: [
      {
        concept: "write() returning false",
        confuses: "They think the data was lost.",
        comments: 5,
        wrongShare: 0.5,
      },
    ],
    transcripts: { sample: spoken("Streams and backpressure", "streams.txt") },
  },
  {
    id: "thanks",
    title: THANKS.title,
    notes: "You made it. Thank you!",
    worthADraft: false,
    confusing: [],
    transcripts: { sample: THANKS },
  },
];

const lectureFileSchema = z.strictObject({
  course: z.string().trim().min(1).max(255),
  /** Its place in the course: what came before it has been taught. */
  position: z.number(),
  title: z.string().trim().min(1).max(255),
  notes: z.string().default(""),
  worthADraft: z.boolean(),
  confusing: z
    .array(
      z.strictObject({
        concept: z.string().min(1),
        confuses: z.string().min(1),
        comments: z.int().min(1).default(3),
        wrongShare: z.number().min(0).max(1).nullable().default(null),
      }),
    )
    .default([]),
});

/** One folder per lecture: `lecture.json` and its transcripts (`*.vtt`). */
export function readCases(folder: string): BenchCase[] {
  const cases = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name: id }) => {
      const at = path.join(folder, id);
      const file = path.join(at, "lecture.json");
      const broken = (what: string, why: string): never => {
        throw new Error(`${what}: ${why}`);
      };
      if (!existsSync(file)) broken(file, "there is no such file.");
      let json: unknown;
      try {
        json = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        broken(file, "it is not JSON.");
      }
      const read = lectureFileSchema.safeParse(json);
      if (!read.success) return broken(file, z.prettifyError(read.error));
      const names = readdirSync(at)
        .filter((name) => name.endsWith(".vtt"))
        .sort();
      if (names.length === 0) broken(at, "it has no transcript (.vtt).");
      const transcripts = Object.fromEntries(
        names.map((name) => {
          const vtt = path.join(at, name);
          const lines = vttToLines(readFileSync(vtt, "utf8"));
          if (lines.length === 0) broken(vtt, "nothing is said in it.");
          return [
            name.slice(0, -".vtt".length),
            {
              title: read.data.title,
              lines: lines.map(({ from, text }) => ({ at: from, text })),
              seconds: lines.at(-1)!.to,
            },
          ];
        }),
      );
      return { id, ...read.data, transcripts };
    })
    .sort((left, right) => left.position - right.position);
  if (cases.length === 0) throw new Error(`${folder}: it holds no lectures.`);
  return cases;
}

export interface SeededLecture {
  courseId: string;
  lessonId: string;
}
/** Where the lecture with this transcript is, in the test academy. */
export type FindLecture = (caseId: string, source: string) => SeededLecture;

/** A course for each source of transcripts, so no lecture is there twice. */
export async function seedCases(
  flow: FlowApp,
  teacherId: string,
  cases: readonly BenchCase[],
): Promise<FindLecture> {
  const found = new Map<string, SeededLecture>();
  const sources = new Set(cases.flatMap((one) => Object.keys(one.transcripts)));
  const courses = new Set(cases.map((one) => one.course));
  for (const [source, title] of [...sources].flatMap((one) =>
    [...courses].map((course) => [one, course] as const),
  )) {
    const here = cases.filter(
      (one) => one.course === title && one.transcripts[source],
    );
    if (here.length === 0) continue;
    const course = await createCourse(flow, {
      title,
      lessons: here.map(({ title }) => ({ title })),
    });
    await flow.database
      .updateTable("courses")
      .set({
        creator_id: teacherId,
        short_description: null,
        description: null,
      })
      .where("id", "=", course.id)
      .execute();
    for (const [index, one] of here.entries()) {
      const lesson = course.lessons[index]!;
      const at = { courseId: course.id, lessonId: lesson.id };
      await flow.database
        .updateTable("course_lessons")
        .set({ description: one.notes || null })
        .where("id", "=", lesson.id)
        .execute();
      await addTranscript(flow, lesson, one.transcripts[source]!);
      if (one.confusing.length > 0) await addConfusion(flow, at, one.confusing);
      found.set(`${one.id}/${source}`, at);
    }
  }
  clearAllCaches();
  return (caseId, source) => {
    const at = found.get(`${caseId}/${source}`);
    if (!at) throw new Error(`"${caseId}" has no transcript "${source}".`);
    return at;
  };
}
