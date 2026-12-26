/**
 * Hands core's Downloads pages to the plugin that keeps lessons on the device
 * (see `provideOfflineLibraryPages`). Imported for this effect; the pages'
 * code loads when they are first drawn.
 */

import {
  provideOfflineLibraryPages,
  type OfflineLibraryPagesProps,
} from "@veolms/web-core";
import { lazy, Suspense } from "react";
import { CourseCatalogueLoadingSkeleton } from "../courses/CourseCatalogueSkeleton";

const load = () => import("./OfflineLibraryPages");
const Pages = lazy(load);

function DownloadsPages(props: OfflineLibraryPagesProps) {
  return (
    <Suspense
      fallback={
        props.courseSlug ? null : (
          <CourseCatalogueLoadingSkeleton role="student" />
        )
      }
    >
      <Pages {...props} />
    </Suspense>
  );
}

provideOfflineLibraryPages(Object.assign(DownloadsPages, { preload: load }));
