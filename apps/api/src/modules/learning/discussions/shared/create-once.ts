import { httpError } from "../../../../lib/errors.ts";

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === "23505";

/**
 * Creates an entry under the id the app chose for it, or gives back the one
 * already made with it: the app sends again what it got no answer to. An id
 * another person's entry has is refused, without a word about that entry.
 */
export async function createOnce<Row extends { userId: string | null }, T>({
  id,
  userId,
  find,
  present,
  create,
}: {
  id: string | undefined;
  userId: string;
  find: (id: string) => Promise<Row | null | undefined>;
  present: (row: Row) => Promise<T>;
  create: (id: string) => Promise<T>;
}): Promise<T> {
  if (!id) return create(crypto.randomUUID());
  const existing = async () => {
    const row = await find(id);
    if (!row) return null;
    if (row.userId !== userId) {
      throw httpError(409, "ID_IN_USE", "This could not be posted. Try again.");
    }
    return { made: await present(row) };
  };
  const before = await existing();
  if (before) return before.made;
  try {
    return await create(id);
  } catch (error) {
    // The same one, sent from two places at the same moment.
    const other = isDuplicateKey(error) ? await existing() : null;
    if (!other) throw error;
    return other.made;
  }
}
