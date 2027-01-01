import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { Link } from "react-router";
import { QuestionPosts } from "../../coding-challenge/posts/QuestionPosts";
import { buttonClassName } from "../../components/Button";

/**
 * The posts about a question, opened at the one a link names: for whoever
 * reads it outside the challenge, or cannot open the question itself (staff
 * who moderate the posts, or a learner it has closed to).
 */
export function LinkedPostPage({
  assignmentId,
  title,
  threadId,
  replyId,
  problemPath,
  onClose,
}: {
  assignmentId: string;
  title: string | undefined;
  threadId: string;
  replyId: string | null;
  /** Null when they may not open the question. */
  problemPath: string | null;
  onClose: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto text-(--text)">
      <header className="sticky top-0 z-10 flex min-h-14 items-center gap-2 border-b border-(--border) bg-(--main-surface) px-3">
        <button
          type="button"
          aria-label="Back"
          onClick={onClose}
          className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <ArrowLeft size={20} weight="bold" aria-hidden="true" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">
          {title ?? "Discussion"}
        </h1>
        {problemPath ? (
          <Link
            to={problemPath}
            replace
            className={buttonClassName({ variant: "helper" })}
          >
            Open the problem
          </Link>
        ) : null}
      </header>
      <div className="mx-auto max-w-190 px-4 py-5">
        <QuestionPosts
          assignmentId={assignmentId}
          focus={{ threadId, replyId }}
        />
      </div>
    </div>
  );
}
