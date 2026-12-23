import { COURSE_COVER_ART } from "@veolms/contracts";
import type { CoursePictureKind } from "../../course-editor/CoursePictureUpload";

/**
 * Everything staff read about a course's cover art, in one place: the name
 * "Lock screen picture" is not final. In code, the API and the native apps
 * it is always `coverArt`. The browser tests name it too
 * (`tests/journeys/72-course-lock-screen-picture.spec.ts`).
 */
export const LOCK_SCREEN_PICTURE: CoursePictureKind = {
  key: "cover-art",
  shape: "coverArt",
  name: "Lock screen picture",
  noun: "lock screen picture",
  plural: "Lock screen pictures",
  adjustDescription:
    "Drag the picture and zoom to frame it. Keep the main subject in the middle: phones may cut off the top and bottom.",
  emptyHint: `Drop a picture here, or choose a file. Square, at least ${COURSE_COVER_ART.minSide} × ${COURSE_COVER_ART.minSide}, up to 10 MB. Shown on the learner's phone, on the lock screen and in notifications, while a lesson keeps playing in the background. Avoid text in it.`,
  shownWhere:
    "Shown on the learner's phone, on the lock screen and in notifications, while a lesson keeps playing in the background.",
  accepts: {
    types: COURSE_COVER_ART.mimeTypes,
    message: "Please choose a JPG, PNG or WebP picture.",
  },
  mustBeAdjusted: true,
  servedWidth: COURSE_COVER_ART.width,
  wholePreview: true,
};
