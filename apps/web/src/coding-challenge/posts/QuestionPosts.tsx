import { LockIcon } from "@phosphor-icons/react/Lock";
import type { QuestionThreadsAccess } from "@veolms/contracts";
import { useState } from "react";
import {
  CenteredLoadingSpinner,
  LoadingSpinnerIcon,
} from "../../components/LoadingSpinner";
import { CodingQuestionContext } from "../../learning/discussion-editor/codingQuestionContext";
import { DiscussionLoadError } from "../../learning/DiscussionLoadError";
import { useCurrentUser } from "../../services/auth";
import { useQuestionThreads } from "../../services/coding-challenge";
import {
  useThreadDetails,
  type LearningThreadEntity,
} from "../../services/learning-interactions";
import { NewQuestionPost } from "./NewQuestionPost";
import { QuestionPost } from "./QuestionPost";

export interface QuestionPostsProps {
  assignmentId: string;
  /** A post, and maybe a reply in it, that a link led to. */
  focus?: { threadId: string; replyId?: string | null } | null;
  /** The words of the box to write in. */
  ask?: string;
  className?: string;
}

const CLOSED_WORDS: Record<
  NonNullable<QuestionThreadsAccess["reason"]>,
  string
> = {
  hidden_pattern:
    "Posts open once you solve it, so nobody gives the pattern away.",
  quick_check: "Comments open when your quick check is over.",
  locked: "Comments open with the problem.",
};

/** The posts about one coding question. */
export function QuestionPosts(props: QuestionPostsProps) {
  // Another question starts clean: nothing typed for one is posted on another.
  return (
    <CodingQuestionContext value={props.assignmentId}>
      <Posts key={props.assignmentId} {...props} />
    </CodingQuestionContext>
  );
}

function Posts({
  assignmentId,
  focus,
  ask,
  className = "",
}: QuestionPostsProps) {
  const { data: user } = useCurrentUser();
  const currentUser = user
    ? {
        name: user.displayName || user.username || "",
        avatar: user.avatarDataUrl ?? "",
      }
    : null;
  const list = useQuestionThreads(assignmentId);
  // Read by its id: it may be far down the list, or the learner's own on a
  // question that has closed since.
  const linkedQuery = useThreadDetails(focus?.threadId);
  const [clearedId, setClearedId] = useState<string | null>(null);
  // A post whose reply was refused because the posts closed: it stays, with
  // what was typed under it.
  const [refused, setRefused] = useState<LearningThreadEntity | null>(null);
  const [notice, setNotice] = useState("");

  const access = list.data?.pages[0]?.access;
  const closed = access?.state === "closed";
  const total = list.data?.pages[0]?.total ?? 0;
  const linkedThread =
    linkedQuery.data?.codingAssignmentId === assignmentId
      ? linkedQuery.data
      : null;
  const listed = list.data?.pages.flatMap((page) => page.threads) ?? [];
  const threads = [
    ...(linkedThread ? [linkedThread] : []),
    ...listed.filter((thread) => thread.id !== linkedThread?.id),
  ];
  if (refused && !threads.some((thread) => thread.id === refused.id)) {
    threads.unshift(refused);
  }

  return (
    <section
      aria-label="Discussion about this problem"
      // The card's buttons are made finger sized on touch screens.
      className={`grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 pointer-coarse:[&_[data-comment-engagement]_button]:min-h-11 pointer-coarse:[&_[data-reply-engagement]_button]:min-h-11 ${className}`}
    >
      {currentUser && access && (
        <NewQuestionPost
          assignmentId={assignmentId}
          avatar={currentUser.avatar}
          closed={closed}
          ask={ask}
        />
      )}
      {list.data ? (
        <>
          {!closed && total > 0 && (
            <h3 className="m-0 text-base font-bold text-(--text)">
              {total} {total === 1 ? "discussion" : "discussions"}
            </h3>
          )}
          {threads.length > 0 && (
            <ul className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-1.5 px-3 py-0 sm:px-4">
              {threads.map((thread) => (
                <QuestionPost
                  key={thread.id}
                  assignmentId={assignmentId}
                  thread={thread}
                  currentUser={currentUser}
                  linked={
                    focus &&
                    thread.id === focus.threadId &&
                    clearedId !== thread.id
                      ? {
                          replyId: focus.replyId ?? null,
                          onClear: () => setClearedId(thread.id),
                        }
                      : null
                  }
                  onReplyRefused={setRefused}
                  onNotice={setNotice}
                />
              ))}
            </ul>
          )}
          {closed ? (
            <p className="m-0 flex items-center gap-3 rounded-xl bg-(--surface) p-4.5 text-[0.9375rem] text-(--text-secondary)">
              <LockIcon
                size={20}
                weight="fill"
                className="shrink-0 text-(--muted)"
                aria-hidden="true"
              />
              {CLOSED_WORDS[access?.reason ?? "locked"]}
            </p>
          ) : threads.length === 0 ? (
            <p className="m-0 text-[0.9375rem] text-(--muted)">
              No posts yet. Say where you are stuck, or what helped.
            </p>
          ) : null}
          {list.hasNextPage && (
            <button
              type="button"
              disabled={list.isFetchingNextPage}
              aria-busy={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center justify-self-center rounded-lg border-0 bg-(--surface) px-4 text-sm font-semibold text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-wait disabled:opacity-60"
            >
              {list.isFetchingNextPage ? (
                <LoadingSpinnerIcon size={16} />
              ) : list.isFetchNextPageError ? (
                "Retry loading posts"
              ) : (
                "Load more posts"
              )}
            </button>
          )}
        </>
      ) : list.isError ? (
        <DiscussionLoadError
          subject="the discussion"
          testId="question-posts-error"
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : (
        <CenteredLoadingSpinner label="Loading discussion" />
      )}
      <p role="status" className="m-0 text-sm text-(--muted) empty:sr-only">
        {notice}
      </p>
    </section>
  );
}
