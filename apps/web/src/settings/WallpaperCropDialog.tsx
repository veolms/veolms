import { PictureAdjustDialog } from "../components/PictureAdjustDialog";
import {
  LAPTOP_WALLPAPER_ASPECT,
  type LaptopWallpaperCrop,
} from "../home/learner/laptopWallpaperImage";

/**
 * Where a picture picked for the home wallpaper sits on the laptop's
 * screen: the learner drags it into place and zooms in, in the screen's own
 * shape, and the part in the frame is what is kept.
 */
export function WallpaperCropDialog({
  imageUrl,
  isSaving,
  error,
  onClose,
  onConfirm,
}: {
  imageUrl: string;
  isSaving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (crop: LaptopWallpaperCrop) => void;
}) {
  return (
    <PictureAdjustDialog
      imageUrl={imageUrl}
      aspect={LAPTOP_WALLPAPER_ASPECT}
      title="Place your wallpaper"
      description="Drag the picture to choose the part that shows, and pinch or use the slider to zoom."
      isSaving={isSaving}
      error={error}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
