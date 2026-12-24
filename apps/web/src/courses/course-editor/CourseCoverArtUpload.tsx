import { LOCK_SCREEN_PICTURE } from "../course-edit/basics/lockScreenPicture";
import {
  CoursePictureUpload,
  type CoursePictureUploadProps,
} from "./CoursePictureUpload";

/**
 * The square picture the phone's media controls show while a lesson plays
 * in the background.
 */
export function CourseCoverArtUpload(
  props: Omit<CoursePictureUploadProps, "kind">,
) {
  return <CoursePictureUpload kind={LOCK_SCREEN_PICTURE} {...props} />;
}
