import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import {
  newLearnerCode,
  PERSONAL_FIELDS,
  safeError,
  toLearnerCodes,
} from "./learner-codes.ts";

const LEARNER = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";

const codesFor = async (ids: readonly string[]) =>
  new Map(ids.map((id) => [id, id === LEARNER ? "L-AAAAAA" : "L-BBBBBB"]));

/** Every key anywhere in a value. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, inner]) => [
      key,
      ...keysOf(inner),
    ]);
  return [];
}

await test("a learner code looks like L-K7QF2M and differs each time", () => {
  const codes = new Set(Array.from({ length: 50 }, newLearnerCode));
  for (const code of codes) assert.match(code, /^L-[A-Z2-9]{6}$/u);
  assert.equal(codes.size, 50);
});

await test("a mapped answer has no personal field and codes instead of learner ids", async () => {
  const mapped = await toLearnerCodes(
    {
      course: { id: "c-1", title: "Node" },
      learners: [
        {
          learnerId: LEARNER,
          name: "Riya",
          email: "riya@example.com",
          phone: "+91 98765 43210",
          username: "riya",
          avatarUrl: "https://x/a.png",
          progress: 40,
        },
        { learnerId: OTHER, fullName: "Kabir", address: "Pune" },
      ],
      learnerIds: [LEARNER, OTHER],
      certificateCode: "CERT-1",
    },
    codesFor,
  );
  assert.deepEqual(mapped, {
    course: { id: "c-1", title: "Node" },
    learners: [
      { learnerCode: "L-AAAAAA", progress: 40 },
      { learnerCode: "L-BBBBBB" },
    ],
    learnerCodes: ["L-AAAAAA", "L-BBBBBB"],
  });
  assert.deepEqual(
    keysOf(mapped).filter((key) => PERSONAL_FIELDS.has(key)),
    [],
  );
});

await test("an answer with no learner in it asks for no codes and stays as it is", async () => {
  let asked = 0;
  const value = { courses: [{ id: "c-1", title: "Node" }] };
  assert.deepEqual(
    await toLearnerCodes(value, async () => {
      asked += 1;
      return new Map();
    }),
    value,
  );
  assert.equal(asked, 0);
});

await test("an error quoting an email or a phone leaves as a fixed text with the same status and code", () => {
  for (const message of [
    "riya@example.com is already enrolled.",
    "No account for +91 98765 43210.",
    "No account for 98765-43210.",
    "No account for (987) 654-3210.",
    "No account for 9876543210.",
  ]) {
    const safe = safeError(
      new AppError(409, "ALREADY_ENROLLED", message),
    ) as AppError;
    assert.ok(safe instanceof AppError);
    assert.equal(safe.statusCode, 409);
    assert.equal(safe.code, "ALREADY_ENROLLED");
    assert.doesNotMatch(safe.message, /riya|98765|987|3210/u);
  }
  const named = safeError(
    new AppError(
      404,
      "STUDENT_NOT_FOUND",
      "Student with username 'riya' was not found.",
    ),
  ) as AppError;
  assert.equal(named.message, "Not found.");
  assert.equal(named.code, "STUDENT_NOT_FOUND");
  const inDetails = safeError(
    new AppError(400, "BAD", "Refused.", undefined, {
      learner: { email: "riya@example.com" },
    }),
  ) as AppError;
  assert.equal(inDetails.details, undefined);
});

await test("an error with ids only keeps its message; other errors pass unchanged", () => {
  const plain = new AppError(
    404,
    "LESSON_NOT_FOUND",
    "Lesson 22222222-2222-4222-8222-222222222222 not found.",
  );
  assert.equal(safeError(plain), plain);
  const crash = new Error("database down");
  assert.equal(safeError(crash), crash);
});

await test("ids and dates are not phones: the message stays", () => {
  for (const message of [
    "Lesson 22222222-2222-4222-8222-222222222222 not found.",
    "Expired at 2026-12-22T10:00:00.000Z.",
    "Expired at 2026-12-22 10:00:00.",
    "Expired on 2026-12-22, made 2026-12-21.",
  ]) {
    const error = new AppError(409, "EXPIRED", message);
    assert.equal(safeError(error), error, message);
  }
});

await test("the other names personal details go by are dropped; staff names have their own key", async () => {
  assert.deepEqual(
    await toLearnerCodes(
      {
        staffName: "Asha",
        studentId: LEARNER,
        studentIds: [OTHER],
        studentName: "Riya",
        studentEmail: "r@x.com",
        learnerName: "Riya",
        learnerEmail: "r@x.com",
        buyerName: "Riya",
        buyerEmail: "r@x.com",
        userName: "riya",
        userEmail: "r@x.com",
        userId: LEARNER,
        phoneNo: "1",
        phoneNumber: "1",
        avatarSrcSet: "x",
        displayUsername: "riya",
      },
      codesFor,
    ),
    { staffName: "Asha", learnerCode: "L-AAAAAA", learnerCodes: ["L-BBBBBB"] },
  );
});
