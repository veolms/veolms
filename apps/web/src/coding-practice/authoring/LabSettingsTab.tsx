import { useId, useRef, useState } from "react";
import { GlobeHemisphereWestIcon } from "@phosphor-icons/react/GlobeHemisphereWest";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { LifebuoyIcon } from "@phosphor-icons/react/Lifebuoy";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import type { CodingDifficulty } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import {
  SettingGroup,
  SettingRow,
} from "../../components/lesson-editor/SettingRow";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import { useDeleteCodingExercise } from "../../services/coding-practice";
import { LAB_FIELD } from "../shared/ui";
import { MocksEditor } from "./ExtrasEditors";
import {
  MinutesField,
  PracticeFormatFields,
  TopicsRow,
} from "./PracticeFormatFields";
import type { ExerciseForm } from "./useExerciseForm";

type Change = (patch: Partial<ExerciseForm>) => void;

/**
 * A lab's Settings tab (spec 2.10): six named groups stacked on the tab's
 * card, one setting per line with the reason for it. No setting here saves
 * anything different from before; only the layout changed.
 */
export function LabSettingsTab({
  exerciseId,
  form,
  change,
  onDeleted,
}: {
  exerciseId: string;
  form: ExerciseForm;
  change: Change;
  onDeleted?: () => void;
}) {
  const ids = useId();
  return (
    <div className="grid gap-1.5 pb-2">
      <SettingGroup
        colour="sky"
        icon={InfoIcon}
        title="About this lab"
        purpose="What learners see on the lab's card."
      >
        <SettingRow
          name="Title"
          reason="The lab's name."
          controlId={`${ids}-title`}
        >
          <input
            id={`${ids}-title`}
            value={form.title}
            onChange={(event) => change({ title: event.target.value })}
            className={`${LAB_FIELD} h-9.5`}
            maxLength={160}
          />
        </SettingRow>
        <SettingRow name="Difficulty" reason="Shown as a label on the card.">
          <ChoiceButtons<CodingDifficulty>
            label="Difficulty"
            value={form.difficulty}
            onChange={(difficulty) => change({ difficulty })}
            options={[
              { value: "easy", label: "Easy", dot: "green" },
              { value: "medium", label: "Medium", dot: "amber" },
              { value: "hard", label: "Hard", dot: "red" },
            ]}
          />
        </SettingRow>
        <SettingRow
          name="Minutes it takes"
          reason="A rough guess for one learner."
          controlId={`${ids}-minutes`}
        >
          <MinutesField
            id={`${ids}-minutes`}
            value={form.estimatedMinutes}
            min={1}
            max={240}
            fallback={1}
            onChange={(estimatedMinutes) => change({ estimatedMinutes })}
          />
        </SettingRow>
        <TopicsRow form={form} change={change} />
      </SettingGroup>
      <PracticeFormatFields form={form} change={change} />
      <SettingGroup
        colour="teal"
        icon={LifebuoyIcon}
        title="Help for learners"
        purpose="Small aids while they work."
      >
        <SettingRow
          name="Show what hidden tests check"
          reason="After a failed submit."
        >
          <Switch
            label="Show what hidden tests check"
            checked={form.settings.showHiddenInputs}
            onChange={(showHiddenInputs) =>
              change({ settings: { ...form.settings, showHiddenInputs } })
            }
          />
        </SettingRow>
        <SettingRow
          name="Suggest a bigger screen"
          reason="Tell phone learners it is easier there."
        >
          <Switch
            label="Suggest a bigger screen"
            checked={form.settings.bestOnDesktop}
            onChange={(bestOnDesktop) =>
              change({ settings: { ...form.settings, bestOnDesktop } })
            }
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        colour="violet"
        icon={GlobeHemisphereWestIcon}
        title="Network requests"
        purpose="Code in this lab has no internet. List the requests it may make and what they answer."
      >
        <MocksEditor
          mocks={form.settings.mocks}
          onChange={(mocks) =>
            change({ settings: { ...form.settings, mocks } })
          }
        />
      </SettingGroup>
      {onDeleted ? (
        <DeleteLabGroup exerciseId={exerciseId} onDeleted={onDeleted} />
      ) : null}
    </div>
  );
}

/**
 * "Delete this lab": "Delete lab" asks first ("Delete this lab?"), then
 * Delete or Cancel. Focus moves to Cancel when the question opens and back
 * to "Delete lab" when it closes, so the keyboard never lands on nothing.
 */
function DeleteLabGroup({
  exerciseId,
  onDeleted,
}: {
  exerciseId: string;
  onDeleted: () => void;
}) {
  const remove = useDeleteCodingExercise();
  const [confirming, setConfirming] = useState(false);
  const askRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <SettingGroup
      colour="red"
      icon={TrashIcon}
      title="Delete this lab"
      purpose="You are asked to confirm first."
    >
      <SettingRow
        name="Delete"
        reason="Removes the lab and learners' attempts on it."
      >
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-sm font-semibold text-(--text)">
                Delete this lab?
              </span>
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(exerciseId, { onSuccess: () => onDeleted() })
                }
              >
                Delete
              </Button>
              <Button
                ref={cancelRef}
                variant="quiet"
                onClick={() => {
                  setConfirming(false);
                  requestAnimationFrame(() => askRef.current?.focus());
                }}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              ref={askRef}
              variant="dangerOutline"
              elevation="flat"
              onClick={() => {
                setConfirming(true);
                requestAnimationFrame(() => cancelRef.current?.focus());
              }}
            >
              Delete lab
            </Button>
          )}
          {remove.error ? (
            <span role="alert" className="text-sm text-(--danger)">
              {getApiError(remove.error).message}
            </span>
          ) : null}
        </div>
      </SettingRow>
    </SettingGroup>
  );
}
