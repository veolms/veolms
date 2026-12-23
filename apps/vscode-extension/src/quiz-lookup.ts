/** The quiz a lesson link or row opens, or what to tell the learner when none opens. */
export async function quizLookup(
  find: () => Promise<{ quizAssignmentId?: string | null } | undefined>,
  known?: string,
): Promise<{ id: string } | { say: string }> {
  try {
    // Read even when the row knows the quiz: the caller takes the lock and the title from the lesson.
    const lesson = await find();
    const id = known ?? lesson?.quizAssignmentId;
    return id ? { id } : { say: "This lesson has no quiz." };
  } catch {
    // Offline or signed out. A row's quiz still opens: it says so itself.
    return known
      ? { id: known }
      : {
          say: "The quiz could not be opened. Check your internet connection and try again.",
        };
  }
}
