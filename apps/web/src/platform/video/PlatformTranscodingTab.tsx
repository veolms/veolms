import { useState } from "react";
import { useTranscodingProfiles } from "../../services/media-processing";
import { PlatformSettingsStatus } from "../PlatformSettingsStatus";
import { TranscodingProfileEditor } from "./TranscodingProfileEditor";
import { TranscodingProfileList } from "./TranscodingProfileList";

/**
 * Platform → Transcoding profiles: the built-in profiles and the Advanced
 * ones made from them, and, opened from the list, one profile's editor.
 * Which one every new video uses is chosen in Video processing, above it in Media processing.
 */
export function PlatformTranscodingTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const query = useTranscodingProfiles();
  const [editingId, setEditingId] = useState<string | null>(null);
  const data = query.data;
  const editing = data?.profiles.find((profile) => profile.id === editingId);

  return (
    <div className="settings-content">
      {data && editing ? (
        <TranscodingProfileEditor
          // A fresh draft for each profile, and after each save.
          key={`${editing.id}:${editing.updatedAt}`}
          profile={editing}
          isSiteProfile={editing.id === data.siteProfileId}
          onBack={() => setEditingId(null)}
          setNotice={setNotice}
        />
      ) : (
        <>
          <header className="settings-detail__header">
            <div>
              <h2>Transcoding profiles</h2>
              <p>
                The qualities and encoder settings a video is made with. The
                built-in profiles suit most courses; duplicate one as Advanced
                to change its sizes, bitrates and encoder options. Choose the
                one every new video uses in Video processing.
              </p>
            </div>
          </header>
          {data ? (
            <TranscodingProfileList
              profiles={data.profiles}
              siteProfileId={data.siteProfileId}
              onEdit={setEditingId}
              setNotice={setNotice}
            />
          ) : (
            <PlatformSettingsStatus
              isError={query.isError}
              onRetry={() => void query.refetch()}
            />
          )}
        </>
      )}
    </div>
  );
}
