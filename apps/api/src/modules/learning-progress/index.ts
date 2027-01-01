// Public entry point of the learning-progress module for other modules.
//
// Only what the courses module needs is exported here. The main service
// (`learning-progress.service.ts`) reads the curriculum through the courses
// module; exporting it from this file would make courses and learning
// progress import each other.
export {
  createLessonProgressResetService,
  type LessonProgressResetService,
} from "./lesson-progress-reset.service.ts";
// Used by the media module's playback bootstrap.
export {
  createLessonPositionReader,
  type LessonPositionReader,
} from "./lesson-position.service.ts";
export {
  createLessonPlaybackRecorder,
  type LessonPlaybackRecorder,
} from "./lesson-playback.service.ts";
// Used by coding practice: practice time and solved questions count into the day.
export {
  createLearningActivityCredit,
  type LearningActivityCredit,
} from "./learning-activity-credit.service.ts";
// Used by course certificates: the share of a course's lessons finished,
// and what the server saw of them being watched.
export {
  createCourseCompletionReader,
  type CourseCompletion,
  type CourseCompletionReader,
  type CourseWatchEvidence,
} from "./course-completion.service.ts";
// Used by the courses module: the learners a lesson's delete question names.
export { countLearnersStarted } from "./lesson-learners.service.ts";
// Used by the coding challenge: day ticks, goal and streak as Progress has them.
export {
  createLearningDays,
  type LearningDay,
  type LearningDays,
  type LearningDaysView,
} from "./learning-days.service.ts";
