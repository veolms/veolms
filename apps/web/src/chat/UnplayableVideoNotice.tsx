import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { VideoPlayerNotice } from "@veolms/video-player";

/**
 * In place of the player, for a chat video whose picture this device can't
 * decode (an iPhone's HEVC on most PCs and many Android phones): said
 * plainly, with the way to still watch it, instead of a black picture with
 * sound or "the problem is in the video". The player's own notice, so it
 * looks like every other video message.
 */
export function UnplayableVideoNotice({
  format,
  downloadUrl,
  name,
}: {
  /** The picture's format as people know it ("HEVC (H.265)"). */
  format: string | null;
  /** Where Download saves it from; none on the send screen. */
  downloadUrl?: string | undefined;
  name: string;
}) {
  const kind = format ? `in ${format}, a format` : "in a format";
  return (
    <div className="relative size-full overflow-hidden rounded-[inherit] bg-black">
      <VideoPlayerNotice
        role="alert"
        title="This video can't play on this device"
        message={
          downloadUrl
            ? `It's ${kind} this device can't show. Download it to watch it in another app.`
            : `It's ${kind} this device can't show, and some people may not be able to play it either.`
        }
        icon={
          <WarningCircle size={42} weight="fill" className="text-amber-300" />
        }
        action={
          downloadUrl
            ? {
                label: "Download",
                icon: <DownloadSimple size={18} />,
                onSelect: () => {
                  const link = document.createElement("a");
                  link.href = downloadUrl;
                  link.download = name;
                  link.click();
                },
              }
            : undefined
        }
      />
    </div>
  );
}
