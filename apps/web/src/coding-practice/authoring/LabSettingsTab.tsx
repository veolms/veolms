import { useId } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GlobeHemisphereWestIcon } from "@phosphor-icons/react/GlobeHemisphereWest";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { LifebuoyIcon } from "@phosphor-icons/react/Lifebuoy";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import type {
  CodingDifficulty,
  CodingExercise,
  CourseCodingExercise,
  RestoreCodingExerciseRequest,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import {
  SettingGroup,
  SettingRow,
} from "../../components/lesson-editor/SettingRow";
import { useEditorDrafts } from "../../editing/drafts";
import { usePageHistory } from "../../editing/history";
import { type PendingDelete, usePageSave } from "../../editing/save";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import { useGetThingUses } from "../../services/courses";
import {
  codingKeys,
  codingPracticeService,
  useRestoreCodingExercise,
} from "../../services/coding-practice";
import { lessonNotesKeys } from "../../services/lesson-notes";
import { LAB_FIELD } from "../shared/ui";
import { MocksEditor } from "./ExtrasEditors";
import {
  MinutesField,
  PracticeFormatFields,
  TopicsRow,
} from "./PracticeFormatFields";
import { restoreLinksOf } from "./labAddStep";
import { useLabSaveHost } from "./labSaveGroups";
import type { ExerciseForm } from "./useExerciseForm";

type Change = (patch: Partial<ExerciseForm>) => void;

/**
 * A lab's Settings tab (spec 2.10): six named groups stacked on the tab's
 * card, one setting per line with the reason for it. No setting here saves
 * anything different from before; only the layout changed.
 */
export function LabSettingsTab({
  exercise,
  form,
  change,
  onDeleted,
  onClearPending,
  titleBox,
}: {
  exercise: CodingExercise;
  form: ExerciseForm;
  change: Change;
  onDeleted?: () => void;
  onClearPending?: () => void;
  /** Leaving or Escape in the title box; the line an emptied name shows. */
  titleBox?: {
    notice: string | null;
    done: () => void;
    escape: () => void;
  };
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
            data-edit-path={`lab:${exercise.id}.title`}
            value={form.title}
            onChange={(event) => change({ title: event.target.value })}
            onBlur={() => titleBox?.done()}
            onKeyDown={(event) => {
              if (event.key === "Enter") titleBox?.done();
              // Escape puts the saved name back.
              if (event.key === "Escape") titleBox?.escape();
            }}
            aria-describedby={
              titleBox?.notice ? `${ids}-title-notice` : undefined
            }
            className={`${LAB_FIELD} h-9.5`}
            maxLength={160}
          />
          {titleBox?.notice ? (
            <p
              id={`${ids}-title-notice`}
              role="alert"
              className="mt-1 text-[0.8rem] font-medium text-(--danger)"
            >
              {titleBox.notice}
            </p>
          ) : null}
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
          <div
            className="contents"
            data-edit-path={`lab:${exercise.id}.estimatedMinutes`}
          >
            <MinutesField
              id={`${ids}-minutes`}
              value={form.estimatedMinutes}
              min={1}
              max={240}
              fallback={1}
              onChange={(estimatedMinutes) => change({ estimatedMinutes })}
            />
          </div>
        </SettingRow>
        <div className="contents" data-edit-path={`lab:${exercise.id}.topics`}>
          <TopicsRow form={form} change={change} />
        </div>
      </SettingGroup>
      {/* Its one text box is the time limit, kept in the settings. */}
      <div className="contents" data-edit-path={`lab:${exercise.id}.settings`}>
        <PracticeFormatFields form={form} change={change} />
      </div>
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
        <div
          className="contents"
          data-edit-path={`lab:${exercise.id}.settings`}
        >
          <MocksEditor
            mocks={form.settings.mocks}
            onChange={(mocks) =>
              change({ settings: { ...form.settings, mocks } })
            }
          />
        </div>
      </SettingGroup>
      {onDeleted ? (
        <DeleteLabGroup
          exercise={exercise}
          title={form.title}
          onDeleted={onDeleted}
          onClearPending={onClearPending}
        />
      ) : null}
    </div>
  );
}

/**
 * "Delete this lab": asks through the page (`askDelete` with `uses`) and
 * queues deletion for Save, so Delete or Undo works before and after Save.
 */
function DeleteLabGroup({
  exercise,
  title,
  onDeleted,
  onClearPending,
}: {
  exercise: CodingExercise;
  title: string;
  onDeleted: () => void;
  onClearPending?: () => void;
}) {
  const qc = useQueryClient();
  const { askDelete, queueDelete, cancelDelete } = usePageSave();
  const ownHistory = usePageHistory();
  // The page's own: it outlives this editor, which closes as the delete is
  // chosen, so Redo can still choose the lab for deletion again.
  const pushPendingDelete =
    useLabSaveHost()?.pushPendingDelete ?? ownHistory.pushPendingDelete;
  const restoreMutation = useRestoreCodingExercise();
  // The page's course: the lab's first link may be in another course.
  const courseId =
    useEditorDrafts()?.courseId ?? exercise.assignments[0]?.courseId ?? "";
  const getThingUses = useGetThingUses(courseId);

  const requestDelete = async () => {
    const labelTitle = title.trim() || exercise.title || "Untitled lab";
    const links = restoreLinksOf(exercise);
    const yes = await askDelete({
      kind: "lab",
      name: labelTitle,
      uses: courseId ? () => getThingUses("lab", exercise.id) : undefined,
    });
    if (!yes) return;

    const deleteKey = `lab:${exercise.id}`;
    const deleteLabel = `Lab '${labelTitle}'`;
    // While the delete waits, every list leaves the lab out by the page's
    // queued deletes; the data itself is left alone.
    const stageHide = () => {
      const pending: PendingDelete = {
        key: deleteKey,
        label: deleteLabel,
        part: "practice",
        thing: `lab:${exercise.id}`,
        send: async () => {
          try {
            await codingPracticeService.deleteExercise(exercise.id);
            onClearPending?.();
            // Gone on the server: out of the list before it is fetched.
            if (courseId)
              qc.setQueryData<CourseCodingExercise[]>(
                codingKeys.courseExercises(courseId),
                (old) => old?.filter((item) => item.id !== exercise.id),
              );
            void qc.invalidateQueries({ queryKey: codingKeys.all });
            void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: getApiError(error).message };
          }
        },
        bringBack: () => {
          void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
        },
        restoreSaved: async () => {
          try {
            await restoreMutation.mutateAsync({
              exerciseId: exercise.id,
              payload: { links },
            });
            await qc.invalidateQueries({ queryKey: codingKeys.all });
            void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: getApiError(error).message };
          }
        },
        serverAction: () => ({
          kind: "codingExercise.delete",
          ids: { exerciseId: exercise.id },
          body: { links },
        }),
      };
      queueDelete(pending);
      onDeleted();
    };

    stageHide();
    pushPendingDelete({
      deleteKey,
      label: deleteLabel,
      part: "practice",
      thing: `lab:${exercise.id}`,
      cancel: () => cancelDelete(deleteKey),
      requeue: () => stageHide(),
    });
  };

  return (
    <SettingGroup
      colour="red"
      icon={TrashIcon}
      title="Delete this lab"
      purpose="Removes the lab when you save the page."
    >
      <SettingRow
        name="Delete"
        reason="Removes the lab and learners' attempts on it."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="dangerOutline"
            elevation="flat"
            onClick={() => void requestDelete()}
          >
            Delete lab
          </Button>
        </div>
      </SettingRow>
    </SettingGroup>
  );
}
