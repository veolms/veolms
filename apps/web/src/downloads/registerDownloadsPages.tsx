/**
 * Hands core's Downloads pages to the plugin that keeps lessons on the device
 * (see `provideOfflineLibraryPages`). Imported for this effect; the pages'
 * code loads when they are first drawn, or when the plugin preloads it.
 */

import {
  provideOfflineLibraryPages,
  type OfflineLibraryPagesProps,
} from "@veolms/web-core";
import { lazy, Suspense } from "react";
import { CourseCatalogueLoadingSkeleton } from "../courses/CourseCatalogueSkeleton";
import {
  authenticatedHomeBody,
  courseCatalogueBody,
  courseOverviewBody,
  learnerHomeBody,
} from "../routing/prerenderedBodies";
import { loadProfileMenuModule } from "../shell/academyLazyPages";

const load = () =>
  import("./DownloadsListPage").then((module) => ({
    default: module.DownloadsListPage,
  }));
const Pages = lazy(load);

/**
 * Fetches everything a downloaded lesson, and Home and Courses, load on
 * demand, so that it is there without the internet. One failure does not stop the others; it rejects for
 * the plugin to try again.
 */
async function preload() {
  const results = await Promise.allSettled([
    load(),
    import("../lesson-notes/reader/NotesStage"),
    import("../learning/note-doc/NoteDocBody"),
    import("../lesson-notes/blocks/drawNoteFormula"),
    import("../components/code/shikiTokens").then((code) =>
      code.preloadCodeColours(),
    ),
    authenticatedHomeBody.preload(),
    learnerHomeBody.preload(),
    courseCatalogueBody.preload(),
    courseOverviewBody.preload(),
    import("./offlineCoursePath"),
    // Signing out works without the internet too.
    import("../shell/LogoutConfirmModal"),
    loadProfileMenuModule(),
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

function DownloadsPages(props: OfflineLibraryPagesProps) {
  return (
    <Suspense fallback={<CourseCatalogueLoadingSkeleton role="student" />}>
      <Pages {...props} />
    </Suspense>
  );
}

provideOfflineLibraryPages(Object.assign(DownloadsPages, { preload }));
