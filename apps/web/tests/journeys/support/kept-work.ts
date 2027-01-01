import type { Page } from "@playwright/test";

/**
 * What the editors have written to the browser's drafts database (see
 * `src/editing/drafts/draftDb.ts`), for tests that must not move on until
 * unsaved work is stored, or gone.
 */

/** Every value stored for one path of one lesson, as text (one per tab). */
export async function storedDrafts(
  page: Page,
  lessonId: string,
  path: string,
): Promise<string[]> {
  return page.evaluate(
    ({ lesson, wanted }) =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open("veolms-editor-drafts");
        // No such database yet: stop the upgrade, so none is made here.
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => resolve([]);
        open.onsuccess = () => {
          const db = open.result;
          const done = (values: string[]) => {
            db.close();
            resolve(values);
          };
          if (!db.objectStoreNames.contains("fields")) return done([]);
          const all = db
            .transaction("fields", "readonly")
            .objectStore("fields")
            .getAll();
          all.onerror = () => done([]);
          all.onsuccess = () =>
            done(
              (
                all.result as {
                  lessonId: string;
                  path: string;
                  value: unknown;
                }[]
              )
                .filter(
                  (record) =>
                    record.lessonId === lesson && record.path === wanted,
                )
                .map((record) =>
                  typeof record.value === "string"
                    ? record.value
                    : JSON.stringify(record.value),
                ),
            );
        };
      }),
    { lesson: lessonId, wanted: path },
  );
}
