import { BellRingingIcon as BellRinging } from "@phosphor-icons/react/BellRinging";
import { useId, useState, type ReactNode } from "react";

import { Button } from "../../components/Button";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import { getApiError } from "../../lib/api-error";
import {
  useNotifyCourseLearners,
  useUpsertSettings,
} from "../../services/courses";
import {
  CourseEditSection,
  SWITCH_PHONE_TOUCH,
} from "../course-edit/CourseEditSection";
import { useReportSave } from "../course-edit/useCourseSaveState";
import { SettingsToggle } from "../../settings/SettingsControls";

/**
 * Whether the course's learners see its quizzes at all (owner, 23 Nov
 * 2026: draft or published per course, on by default; each quiz also has
 * its own visibility), and what they are told (22 Nov 2026): about its
 * quizzes (a new quiz, a result), off until the admin turns it on; and,
 * once it is published, about the course itself, sent by hand. The two
 * switches report their saves to the top bar; a failed one rolls back
 * with a toast, so there is nothing to send again.
 */
export function CourseNotificationsCard({
  courseId,
  isPublished,
  quizNotificationsEnabled,
  quizzesPublished,
  onToast,
}: {
  courseId: string | null;
  isPublished: boolean;
  quizNotificationsEnabled: boolean;
  quizzesPublished: boolean;
  /** Says what happened: "success" when it was done, "error" when not. */
  onToast: (message: string, type: "success" | "error") => void;
}) {
  const upsertSettings = useUpsertSettings();
  const notifyLearners = useNotifyCourseLearners();
  // Shown at once; the saved value takes over again on a failure.
  const [quizOn, setQuizOn] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const quizChecked = quizOn ?? quizNotificationsEnabled;
  const [quizzesShown, setQuizzesShown] = useState<boolean | null>(null);
  const quizzesChecked = quizzesShown ?? quizzesPublished;
  const reportQuizzesShown = useReportSave("quizzes-shown");
  const reportQuizNotifications = useReportSave("quiz-notifications");

  const toggleQuizzesShown = (next: boolean) => {
    if (!courseId) return;
    setQuizzesShown(next);
    reportQuizzesShown("saving");
    upsertSettings.mutate(
      { courseId, payload: { quizzesPublished: next } },
      {
        onSuccess: (settings) => {
          const shown = settings.quizzesPublished !== false;
          setQuizzesShown(shown);
          reportQuizzesShown("saved");
          onToast(
            shown
              ? "Learners can see this course's published quizzes."
              : "This course's quizzes are hidden from learners (draft).",
            "success",
          );
        },
        onError: (error) => {
          setQuizzesShown(null);
          reportQuizzesShown({ failed: true });
          onToast(getApiError(error).message, "error");
        },
      },
    );
  };

  const toggleQuiz = (next: boolean) => {
    if (!courseId) return;
    setQuizOn(next);
    reportQuizNotifications("saving");
    upsertSettings.mutate(
      { courseId, payload: { quizNotificationsEnabled: next } },
      {
        onSuccess: (settings) => {
          setQuizOn(settings.quizNotificationsEnabled === true);
          reportQuizNotifications("saved");
          onToast(
            settings.quizNotificationsEnabled === true
              ? "Learners will be notified about quizzes."
              : "Quiz notifications are off for this course.",
            "success",
          );
        },
        onError: (error) => {
          setQuizOn(null);
          reportQuizNotifications({ failed: true });
          onToast(getApiError(error).message, "error");
        },
      },
    );
  };

  // Only a published course has learners to tell.
  const canSend = Boolean(courseId) && isPublished;
  const reasonId = useId();

  const send = () => {
    if (!courseId) return;
    notifyLearners.mutate(courseId, {
      onSuccess: () => {
        setConfirming(false);
        onToast("Notification sent to the course's learners.", "success");
      },
      onError: (error) => onToast(getApiError(error).message, "error"),
    });
  };

  return (
    <CourseEditSection
      colour="violet"
      icon={BellRinging}
      title="Quizzes and notifications"
      purpose="What learners are shown and told"
      bodyClassName="flex flex-col px-4.5 py-1"
    >
      <NotificationRow
        name="Show quizzes to learners"
        line={
          quizzesChecked
            ? "Published: learners see each quiz that is itself published."
            : "Draft: every quiz in this course is hidden from learners."
        }
      >
        <SettingsToggle
          checked={quizzesChecked}
          disabled={!courseId || upsertSettings.isPending}
          onChange={toggleQuizzesShown}
          label="Show quizzes to learners"
          className={SWITCH_PHONE_TOUCH}
        />
      </NotificationRow>
      <NotificationRow
        name="Quiz notifications"
        line="Tell learners when a quiz is added and when they pass or run out of attempts."
      >
        <SettingsToggle
          checked={quizChecked}
          disabled={!courseId || upsertSettings.isPending}
          onChange={toggleQuiz}
          label="Quiz notifications"
          className={SWITCH_PHONE_TOUCH}
        />
      </NotificationRow>
      <NotificationRow
        name="Notify learners about this course"
        line={
          confirming
            ? "Send it to everyone enrolled now? It cannot be taken back once sent."
            : canSend
              ? "Sends a notification to everyone enrolled now."
              : "Publish the course first."
        }
        lineId={reasonId}
      >
        {confirming ? (
          <div className="flex shrink-0 gap-2">
            <Button
              variant="quiet"
              className="whitespace-nowrap max-sm:h-11"
              onClick={() => setConfirming(false)}
              disabled={notifyLearners.isPending}
            >
              Cancel
            </Button>
            <Button
              className="whitespace-nowrap max-sm:h-11"
              onClick={send}
              disabled={notifyLearners.isPending}
            >
              {notifyLearners.isPending ? "Sending…" : "Send now"}
            </Button>
          </div>
        ) : (
          <Button
            variant="quiet"
            className="shrink-0 whitespace-nowrap max-sm:h-11"
            disabled={!canSend}
            aria-describedby={canSend ? undefined : reasonId}
            onClick={() => setConfirming(true)}
          >
            <BellRinging size={16} aria-hidden="true" />
            Send notification
          </Button>
        )}
      </NotificationRow>
    </CourseEditSection>
  );
}

/** One row: its name and line on the left, its control on the right. */
function NotificationRow({
  name,
  line,
  lineId,
  children,
}: {
  name: string;
  line: string;
  lineId?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-3 border-t py-3.5 first:border-t-0 max-[480px]:flex-wrap ${LESSON_EDITOR_HAIRLINE}`}
    >
      {/* At least 12rem for the words: a wide control (a button) drops
          under them on a phone instead of squeezing them. */}
      <div className="min-w-0 flex-1 basis-48">
        <p className="m-0 text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
          {name}
        </p>
        <p
          id={lineId}
          className="m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)"
        >
          {line}
        </p>
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}
