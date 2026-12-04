import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { getLessonEditPath } from "../courseEditorRouting";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LINK_CLASSES =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-2.5 text-[0.78rem] font-semibold text-(--text) no-underline transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)";

export interface EditLessonLinkProps {
  courseId: string | null | undefined;
  lessonId: string;
  /** A lesson still being created has no page yet. */
  pending?: boolean;
}

/**
 * "Edit lesson": opens the lesson on its own page in a new tab. A real
 * link, so middle-click and Ctrl-click work too. A lesson that is not
 * saved yet has no address: the link shows, disabled, and says why.
 */
export function EditLessonLink({
  courseId,
  lessonId,
  pending = false,
}: EditLessonLinkProps) {
  const saved =
    !pending && Boolean(courseId && UUID.test(courseId)) && UUID.test(lessonId);
  const content = (
    <>
      <NotePencil size={14} weight="bold" aria-hidden="true" />
      Edit lesson
    </>
  );
  if (!saved || !courseId) {
    return (
      // Not an <a>: one without an address cannot take focus, and the
      // reason in its title must be reachable from the keyboard.
      <span
        role="link"
        aria-disabled="true"
        tabIndex={0}
        title="Save the lesson first"
        className={`${LINK_CLASSES} cursor-not-allowed opacity-45`}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {content}
      </span>
    );
  }
  return (
    <a
      href={getLessonEditPath(courseId, lessonId)}
      target="_blank"
      rel="noopener noreferrer"
      className={`${LINK_CLASSES} bg-[color-mix(in_srgb,var(--text)_6%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_12%,transparent)]`}
      // The row toggles its editor on a click: opening the page must not.
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {content}
    </a>
  );
}
