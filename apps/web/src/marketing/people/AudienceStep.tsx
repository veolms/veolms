import {
  MARKETING_PICKED_MAX,
  type MarketingAudience,
  type MarketingAudiencePerson,
} from "@veolms/contracts";
import { UserFocusIcon as Pick } from "@phosphor-icons/react/UserFocus";
import { useState } from "react";

import { Button } from "../../components/Button";
import { useDebounce } from "../../hooks/useDebounce";
import { useMarketingAudienceOptions } from "../../services/marketing";
import {
  audienceIsComplete,
  formatCount,
  type MarketingChannel,
} from "../marketingHelpers";
import { EditorCard } from "../marketingUi";
import { AudiencePeople } from "./AudiencePeople";
import { PeopleLists } from "./PeopleLists";
import { CourseChips, SegmentFields } from "./SegmentFields";
import { StudentPickerDialog } from "./StudentPickerDialog";

/** "3 picked", with a button to change them. */
function PickedStudents({
  count,
  title,
  onOpen,
}: {
  count: number;
  title: string;
  onOpen: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-[13px] font-semibold text-(--text)">
        {title}
        {count ? (
          <span className="font-normal text-(--muted)">
            {" "}
            · {formatCount(count)}
          </span>
        ) : null}
      </h3>
      <Button variant="helper" onClick={onOpen}>
        <Pick size={16} />
        {count ? "Change" : "Choose students"}
      </Button>
    </div>
  );
}

const without = (ids: readonly string[] | undefined, id: string) =>
  (ids ?? []).filter((other) => other !== id);

/** Who gets it: a ready audience, people added, people left out; and who that is. */
export function AudienceStep({
  channel,
  campaignId,
  audience,
  onChange,
}: {
  channel: MarketingChannel;
  campaignId: string;
  audience: MarketingAudience;
  onChange: (audience: MarketingAudience) => void;
}) {
  const [picking, setPicking] = useState<"userIds" | "excludeUserIds" | null>(
    null,
  );
  const courses = useMarketingAudienceOptions().data?.courses ?? [];
  const settled = useDebounce(audience, 400);
  const patch = (changes: Partial<MarketingAudience>) =>
    onChange({ ...audience, ...changes });
  const {
    userIds = [],
    listIds = [],
    excludeUserIds = [],
    excludePersonIds = [],
  } = audience;

  function leaveOut({ userId, personId }: MarketingAudiencePerson) {
    if (userId) {
      patch({
        userIds: without(userIds, userId),
        excludeUserIds: [...without(excludeUserIds, userId), userId].slice(
          -MARKETING_PICKED_MAX,
        ),
      });
    } else if (personId) {
      patch({
        excludePersonIds: [
          ...without(excludePersonIds, personId),
          personId,
        ].slice(-MARKETING_PICKED_MAX),
      });
    }
  }

  return (
    <div className="grid w-full min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
      <div className="grid min-w-0 gap-5">
        <EditorCard title="Send to">
          <SegmentFields
            segment={audience.segment}
            onChange={(segment) => patch({ segment })}
          />
        </EditorCard>

        <EditorCard title="Also add" optional>
          <PickedStudents
            title="Students"
            count={userIds.length}
            onOpen={() => setPicking("userIds")}
          />
          <PeopleLists
            channel={channel}
            value={listIds}
            onChange={(next) => patch({ listIds: next })}
          />
        </EditorCard>

        <EditorCard title="Leave out" optional>
          <div className="grid gap-2">
            <h3 className="m-0 text-[13px] font-semibold text-(--text)">
              Students of a course
            </h3>
            <CourseChips
              label="Leave out students of"
              selected={audience.excludeCourseIds}
              options={courses}
              onChange={(excludeCourseIds) => patch({ excludeCourseIds })}
              placeholder="Add a course to leave out"
            />
          </div>
          <PickedStudents
            title="Students"
            count={excludeUserIds.length}
            onOpen={() => setPicking("excludeUserIds")}
          />
          {excludePersonIds.length ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-[13px] font-semibold text-(--text)">
                People from outside
                <span className="font-normal text-(--muted)">
                  {" "}
                  · {formatCount(excludePersonIds.length)}
                </span>
              </h3>
              <Button
                variant="helper"
                onClick={() => patch({ excludePersonIds: [] })}
              >
                Put back
              </Button>
            </div>
          ) : null}
        </EditorCard>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4">
        <AudiencePeople
          channel={channel}
          audience={audienceIsComplete(settled) ? settled : null}
          onLeaveOut={leaveOut}
        />
      </div>

      {picking ? (
        <StudentPickerDialog
          channel={channel}
          title={picking === "userIds" ? "Add students" : "Leave out students"}
          description={
            picking === "userIds"
              ? "They are added to the people above."
              : "They won’t get it, whatever else is chosen."
          }
          value={audience[picking] ?? []}
          keep={{
            entity: `student-picks-${channel}`,
            entityId: campaignId,
            scope: picking,
          }}
          onClose={() => setPicking(null)}
          onSave={(ids) => {
            patch({ [picking]: ids });
            setPicking(null);
          }}
        />
      ) : null}
    </div>
  );
}
