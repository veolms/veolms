/// <reference types="node" />
import assert from "node:assert/strict";
import { it } from "node:test";

import {
  lessonLimitNotice,
  lessonLimitRefusal,
  VideoEngineError,
} from "../errors";

function licenceError(body: unknown, code = "SHAKA_6007") {
  return new VideoEngineError({
    message: "licence",
    category: "NETWORK",
    code,
    details: [
      {
        data: [
          "uri",
          403,
          typeof body === "string" ? body : JSON.stringify(body),
        ],
      },
    ],
  });
}

it("reads the server's own title and message for a refusal", () => {
  const notice = lessonLimitNotice(
    licenceError({
      error: "LESSON_LIMIT_HOUR",
      title: "Warning",
      message: "Slow down.",
    }),
  );
  assert.deepEqual(notice, { title: "Warning", message: "Slow down." });
});

it("calls a refusal with no title a short break", () => {
  const error = licenceError({
    error: "LESSON_LIMIT_DAY",
    message: "Tomorrow.",
  });
  assert.equal(lessonLimitNotice(error)?.title, "Time for a short break");
  assert.equal(lessonLimitRefusal(error), "Tomorrow.");
});

it("leaves every other error alone", () => {
  assert.equal(lessonLimitNotice(licenceError({ error: "FORBIDDEN" })), null);
  assert.equal(lessonLimitNotice(licenceError("not json")), null);
  assert.equal(
    lessonLimitNotice(
      licenceError({ error: "LESSON_LIMIT_HOUR" }, "SHAKA_1001"),
    ),
    null,
  );
});
