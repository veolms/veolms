import type { ReactNode } from "react";
import { CertificateIcon as Certificate } from "@phosphor-icons/react/Certificate";
import { SealCheckIcon as SealCheck } from "@phosphor-icons/react/SealCheck";
import { Notice } from "../../../components/lesson-editor/Notice";
import { LESSON_EDITOR_HAIRLINE } from "../../../components/lesson-editor/partIdentity";
import { SettingsToggle } from "../../../settings/SettingsControls";
import { CourseCertificateNote } from "../../../certificates/CourseCertificateNote";
import { CourseCertificateThreshold } from "../../../certificates/CourseCertificateThreshold";
import { CourseCertificatesSection } from "../../../certificates/CourseCertificatesSection";
import {
  ClosedSettingsSection,
  CourseEditSection,
  SWITCH_PHONE_TOUCH,
} from "../CourseEditSection";

/**
 * Extras' "Certificates" (spec §9): the switch; when it is on, what a
 * learner must finish, the line printed on the certificate, where its
 * design comes from, and the closed "Issued certificates" row. When it is
 * off only the switch shows.
 */
export function CertificatesSection({
  courseId,
  enabled,
  saving,
  onToggle,
  failedMark,
}: {
  /** The course being edited; none before its first save. */
  courseId?: string | null;
  enabled: boolean;
  saving: boolean;
  onToggle: () => void;
  /** "Save failed" beside the switch's name, when its save failed. */
  failedMark?: ReactNode;
}) {
  const showIssued = Boolean(courseId) && enabled;
  return (
    <CourseEditSection
      colour="amber"
      icon={Certificate}
      title="Certificates"
      purpose="For learners who finish the course"
      bodyClassName={`flex flex-col gap-4 px-4.5 ${showIssued ? "pt-4" : "py-4"}`}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 flex items-center gap-2 text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
            Enable certificate
            {failedMark}
          </p>
          <p className="m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
            Learners get a certificate when they finish enough lessons.
          </p>
        </div>
        <SettingsToggle
          checked={enabled}
          disabled={saving}
          onChange={onToggle}
          label="Toggle certificate"
          className={SWITCH_PHONE_TOUCH}
        />
      </div>
      {enabled ? (
        <div
          className={`flex flex-col gap-4 border-t pt-4 ${LESSON_EDITOR_HAIRLINE}`}
        >
          {courseId ? (
            <>
              <CourseCertificateThreshold
                courseId={courseId}
                disabled={false}
              />
              <CourseCertificateNote courseId={courseId} disabled={false} />
            </>
          ) : (
            <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-2)">
              Save the course to set what learners must finish.
            </p>
          )}
          <Notice title="Design">
            The design finalised in Platform &gt; Certificates, with the
            learner&apos;s name, the course and its line, the date and the
            certificate ID with the address that checks it. Learners are
            notified and emailed the PDF when theirs is issued.
          </Notice>
        </div>
      ) : null}
      {showIssued && courseId ? (
        <ClosedSettingsSection
          inset
          colour="slate"
          icon={SealCheck}
          title="Issued certificates"
          summary="Search, download, revoke or issue one by hand"
        >
          <CourseCertificatesSection courseId={courseId} bare />
        </ClosedSettingsSection>
      ) : null}
    </CourseEditSection>
  );
}
