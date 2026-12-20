import { FingerprintIcon as Fingerprint } from "@phosphor-icons/react/Fingerprint";
import { SettingsToggle } from "../../../settings/SettingsControls";
import {
  useCourseForensicWatermark,
  useSetCourseForensicWatermark,
} from "../../../services/courses";
import { CourseEditSection, SWITCH_PHONE_TOUCH } from "../CourseEditSection";
import { useReportSave } from "../useCourseSaveState";

/**
 * Extras' "Forensic watermark" (Veo Media): every video of the course gets
 * an invisible mark per viewer. Chosen before the course's first video and
 * fixed from then on; turning it on needs VeoLMS connected to Veo Media.
 */
export function ForensicWatermarkSection({ courseId }: { courseId: string }) {
  const state = useCourseForensicWatermark(courseId);
  const save = useSetCourseForensicWatermark(courseId);
  const report = useReportSave("forensic-watermark");

  const data = state.data;
  // Without the right to edit the course there is nothing to set.
  if (!data) return null;

  const send = (enabled: boolean) => {
    report("saving");
    save.mutate(enabled, {
      onSuccess: () => report("saved"),
      onError: () => report({ failed: true, retry: () => send(enabled) }),
    });
  };

  const note = save.error
    ? save.error.message
    : data.locked
      ? "Locked: this course already has videos."
      : !data.available && !data.enabled
        ? "Needs Veo Media. Connect VeoLMS to Veo Media to turn this on."
        : "Each student gets an invisible mark, so a leaked copy can be traced back to them. Locks when you add the first video.";

  return (
    <CourseEditSection
      colour="indigo"
      icon={Fingerprint}
      title="Forensic watermark"
      purpose="Find out who leaked a video"
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
            Mark each student&apos;s copy
          </p>
          <p
            className={`m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal ${save.error ? "text-rose-500" : "text-(--le-text-2)"}`}
          >
            {note}
          </p>
        </div>
        {data.locked ? (
          <span className="text-[calc(0.8125rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--le-text-2)">
            {data.enabled ? "On" : "Off"}
          </span>
        ) : (
          <SettingsToggle
            checked={data.enabled}
            // Off is always allowed while unlocked; on needs Veo Media.
            disabled={save.isPending || (!data.available && !data.enabled)}
            onChange={send}
            label="Forensic watermark"
            className={SWITCH_PHONE_TOUCH}
          />
        )}
      </div>
    </CourseEditSection>
  );
}
