import type { OfflineLibraryPagesProps } from "@veolms/web-core";
import { DownloadsCoursePage } from "./DownloadsCoursePage";
import { DownloadsListPage } from "./DownloadsListPage";

/** Core's pages of the lessons a plugin keeps on this device. */
export default function OfflineLibraryPages(props: OfflineLibraryPagesProps) {
  return props.courseSlug ? (
    <DownloadsCoursePage {...props} courseSlug={props.courseSlug} />
  ) : (
    <DownloadsListPage {...props} />
  );
}
