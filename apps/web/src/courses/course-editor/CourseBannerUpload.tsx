import {
  CoursePictureUpload,
  type CoursePictureKind,
  type CoursePictureUploadProps,
} from "./CoursePictureUpload";

const BANNER: CoursePictureKind = {
  key: "banner",
  shape: "banner",
  name: "Banner",
  noun: "banner",
  plural: "Banner images",
  adjustDescription:
    "Drag the picture and zoom to frame it. It is shown 3:1 across the top of the course page.",
  emptyHint:
    "Drop a picture here, or choose a file. 1920 × 640 (3:1), up to 10 MB. Shown 3:1 across the top of the course page.",
  shownWhere: "Shown 3:1 across the top of the course page on desktop.",
};

/** The wide picture behind the overview page's hero on desktop. */
export function CourseBannerUpload(
  props: Omit<CoursePictureUploadProps, "kind">,
) {
  return <CoursePictureUpload kind={BANNER} {...props} />;
}
