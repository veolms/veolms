// Run: node --test apps/web/src/learning/learningCourseOverview.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasDownloadableResourcesInCurriculum,
  shouldLoadPersonalCourseOverview,
} from "./learningCourseOverview.ts";

const RESOURCE = {
  id: "res-1",
  mediaAssetId: "media-1",
  title: "Resource 1",
};

const curriculumWithResources = {
  sections: [
    {
      id: "sec-1",
      lessons: [{ resources: [] }],
    },
    {
      id: "sec-2",
      lessons: [{ resources: [RESOURCE] }],
    },
  ],
};

const curriculumWithoutResources = {
  sections: [
    {
      id: "sec-1",
      lessons: [{ resources: [] }, {}],
    },
  ],
};

await test("managers always load personal overview even before curriculum loads", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "manager", access: "full" },
      publicCurriculumMissing: false,
      curriculum: undefined,
    }),
    true,
  );
});

await test("missing public curriculum always loads personal overview", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "learner", access: "full" },
      publicCurriculumMissing: true,
      curriculum: curriculumWithoutResources,
    }),
    true,
  );
});

await test("guests never load personal overview even when course has resources", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "guest", access: "limited" },
      publicCurriculumMissing: false,
      curriculum: curriculumWithResources,
    }),
    false,
  );
});

await test("Student view and enrolled learners (viewer=learner, access=full) load personal overview when resources exist", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "learner", access: "full" },
      publicCurriculumMissing: false,
      curriculum: curriculumWithResources,
    }),
    true,
  );
});

await test("learners with full access skip personal overview when the course has no resources", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "learner", access: "full" },
      publicCurriculumMissing: false,
      curriculum: curriculumWithoutResources,
    }),
    false,
  );
});

await test("unenrolled learners (limited, no openSectionIds) stay on public curriculum", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "learner", access: "limited" },
      publicCurriculumMissing: false,
      curriculum: curriculumWithResources,
    }),
    false,
  );
});

await test("partial-access learners load personal overview only if an open section has resources", () => {
  assert.equal(
    hasDownloadableResourcesInCurriculum(curriculumWithResources, {
      viewer: "learner",
      access: "limited",
      openSectionIds: ["sec-1"],
    }),
    false,
  );
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: {
        viewer: "learner",
        access: "limited",
        openSectionIds: ["sec-2"],
      },
      publicCurriculumMissing: false,
      curriculum: curriculumWithResources,
    }),
    true,
  );
});

await test("returns false while access or curriculum is not yet loaded for learners", () => {
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: undefined,
      publicCurriculumMissing: false,
      curriculum: curriculumWithResources,
    }),
    false,
  );
  assert.equal(
    shouldLoadPersonalCourseOverview({
      access: { viewer: "learner", access: "full" },
      publicCurriculumMissing: false,
      curriculum: undefined,
    }),
    false,
  );
});
