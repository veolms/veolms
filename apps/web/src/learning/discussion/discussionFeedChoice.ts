import type {
  DiscussionEntryFilter,
  DiscussionFeedView,
} from "../discussionFeed";

/**
 * The order ("Newest", "Top"…) and the kind ("Questions", "Notes"…) a
 * learner picked in a lesson's discussions, kept for the course while the
 * tab is open. The discussions are drawn anew for each lesson, so without
 * this a learner who chose "Newest" was back on "Top" at the next lesson.
 *
 * Only what the learner picks is kept, not what the page sets by itself (a
 * note link opening "Notes", the list going back to "All" after a post).
 * It is held in memory, not storage: a reload starts on the defaults, as the
 * server draws them, so the first render matches. Nothing is kept on the
 * server, where this module is shared by every request.
 */
interface DiscussionFeedChoice {
  feedView?: DiscussionFeedView;
  entryFilter?: DiscussionEntryFilter;
}

const choicesByCourse = new Map<string, DiscussionFeedChoice>();

function canRemember(courseKey: string | undefined): courseKey is string {
  return typeof window !== "undefined" && Boolean(courseKey);
}

export function getDiscussionFeedChoice(
  courseKey: string | undefined,
): DiscussionFeedChoice {
  if (!canRemember(courseKey)) return {};
  return choicesByCourse.get(courseKey) ?? {};
}

export function rememberDiscussionFeedChoice(
  courseKey: string | undefined,
  choice: DiscussionFeedChoice,
): void {
  if (!canRemember(courseKey)) return;
  choicesByCourse.set(courseKey, {
    ...choicesByCourse.get(courseKey),
    ...choice,
  });
}
