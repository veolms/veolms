import { CameraIcon as Camera } from "@phosphor-icons/react/Camera";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";

/** The icon a kind of file shows when it has no picture. */
export const KIND_ICONS = {
  image: Camera,
  video: VideoCamera,
  audio: Microphone,
  file: FileText,
} as const;
