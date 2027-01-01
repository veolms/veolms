import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CourseLesson,
  LessonContent,
  LessonContentKind,
} from "@veolms/contracts";
import { useEditorDrafts } from "../../editing/drafts";
import { useHistoryValue } from "../../editing/history";
import {
  EMPTY_NAME_MESSAGE,
  nameOrSaved,
  useChangeGroup,
  usePageSave,
  usePendingValue,
  type SaveOutcome,
} from "../../editing/save";
import { clearVideoPlaybackBootstrapCache } from "../../learning/videoPlaybackBootstrap";
import { useGetThingUses } from "../../services/courses";
import type { StudioLessonContentType } from "../curriculum/LessonContentTypeSelector";
import { getSavedReadingBody } from "../course-editor/curriculumItems";
import {
  buildLessonChanges,
  type LessonDraftState,
  type LessonSavedState,
} from "./buildLessonChanges";
import { LESSON_CHANGED_MESSAGE, useLessonSave } from "./useLessonSave";
import {
  LESSON_FIELD_KEPT,
  useLessonEditDraft,
  type LessonPageFields,
} from "./useLessonEditDraft";

type SavedFields = LessonSavedState & {
  description: string;
  contentMediaId: string | null;
  thumbnailMediaId: string | null;
  contents?: LessonContent[];
  isPublished: boolean;
  isPreview: boolean;
  readingBody: string;
};

const savedFieldsOf = (lesson: CourseLesson): SavedFields => ({
  title: lesson.title,
  description: lesson.description ?? "",
  contentType: lesson.contentType,
  contentMediaId: lesson.contentMediaId ?? null,
  thumbnailMediaId: lesson.thumbnailMediaId ?? null,
  contents: lesson.contents,
  isPublished: lesson.isPublished,
  isPreview: lesson.isPreview,
  readingBody: getSavedReadingBody(lesson),
});

/** The file a lesson holds for one kind, as the server last sent it. */
const serverMediaOf = (
  lesson: Pick<SavedFields, "contents" | "contentType" | "contentMediaId">,
  kind: LessonContentKind,
): string | null =>
  lesson.contents?.find((c) => c.contentType === kind)?.mediaId ??
  (lesson.contentType === kind ? (lesson.contentMediaId ?? null) : null);

/**
 * Files and the picture saved here, shown as saved until the course data
 * is asked again: saving them alone does not move the lesson's version, so
 * `justSaved` does not stand in for them. `from` is what the server's copy
 * held when they were sent; once it holds anything else, it is current.
 */
interface SentMedia {
  thumbnail?: { from: string | null; to: string | null };
  kinds: Partial<
    Record<LessonContentKind, { from: string | null; to: string | null }>
  >;
}

function withSentMedia(
  base: SavedFields,
  lesson: CourseLesson,
  sent: SentMedia,
): SavedFields {
  let next = base;
  const thumbnail = sent.thumbnail;
  if (thumbnail && (lesson.thumbnailMediaId ?? null) === thumbnail.from) {
    next = { ...next, thumbnailMediaId: thumbnail.to };
  }
  for (const kind of Object.keys(sent.kinds) as LessonContentKind[]) {
    const file = sent.kinds[kind];
    if (!file || serverMediaOf(savedFieldsOf(lesson), kind) !== file.from)
      continue;
    const contents = next.contents ?? [];
    const has = contents.some((c) => c.contentType === kind);
    next = {
      ...next,
      contents: has
        ? contents.map((c) =>
            c.contentType === kind ? { ...c, mediaId: file.to } : c,
          )
        : [
            ...contents,
            { contentType: kind, mediaId: file.to, body: null, media: null },
          ],
      contentMediaId: next.contentType === kind ? file.to : next.contentMediaId,
    };
  }
  return next;
}

const CONTENT_KINDS: readonly LessonContentKind[] = [
  "video",
  "audio",
  "image",
  "document",
];

const CONTENT_KIND_LABELS: Record<LessonContentKind, string> = {
  video: "Video file",
  audio: "Audio file",
  image: "Image file",
  document: "Document file",
};

export type LessonSaveProblem =
  | { kind: "changedElsewhere"; message: string }
  | { kind: "error"; message: string };

/**
 * The lesson fields Save saves together (title, content type, Published, Free
 * preview, description, reading text, thumbnail, and per-kind attached media).
 * The server's lesson is the base; only what was changed here is kept apart
 * (and in the browser), so a change saved elsewhere shows for every field not
 * touched on this page.
 */
export function useLessonEditFields(courseId: string, lesson: CourseLesson) {
  // Right after a save the course data may not have been asked again yet:
  // what was saved stands in for it until the server's version catches up.
  const [justSaved, setJustSaved] = useState<{
    version: number;
    fields: SavedFields;
  } | null>(null);
  const serverVersion = lesson.detailsVersion;
  const showJustSaved =
    justSaved !== null && (serverVersion ?? -1) < justSaved.version;
  const [sentMedia, setSentMedia] = useState<SentMedia>({ kinds: {} });
  const saved = useMemo(
    () =>
      withSentMedia(
        showJustSaved && justSaved ? justSaved.fields : savedFieldsOf(lesson),
        lesson,
        sentMedia,
      ),
    [justSaved, lesson, sentMedia, showJustSaved],
  );
  // The course data caught up (or moved on): what was sent is no longer
  // stood in for.
  useEffect(() => {
    const server = savedFieldsOf(lesson);
    const thumbnailCurrent =
      !sentMedia.thumbnail ||
      (lesson.thumbnailMediaId ?? null) === sentMedia.thumbnail.from;
    const kinds = Object.keys(sentMedia.kinds) as LessonContentKind[];
    const current = kinds.filter(
      (kind) => serverMediaOf(server, kind) === sentMedia.kinds[kind]?.from,
    );
    if (thumbnailCurrent && current.length === kinds.length) return;
    setSentMedia((previous) => ({
      thumbnail: thumbnailCurrent ? previous.thumbnail : undefined,
      kinds: Object.fromEntries(
        current.map((kind) => [kind, previous.kinds[kind]]),
      ),
    }));
  }, [lesson, sentMedia]);
  const savedVersion = showJustSaved ? justSaved?.version : serverVersion;

  const savedFields = useMemo<LessonPageFields>(
    () => ({
      title: saved.title,
      description: saved.description,
      contentType: saved.contentType as StudioLessonContentType,
      isPublished: saved.isPublished,
      isPreview: saved.isPreview,
      readingBody: saved.readingBody,
    }),
    [saved],
  );
  const pageDraft = useLessonEditDraft(savedVersion, savedFields);
  const { draft, setDraft, baseVersion, rebase, settleSaved } = pageDraft;

  const fields: LessonPageFields = {
    title: draft.title ?? saved.title,
    description: draft.description ?? saved.description,
    // An old "quiz" lesson keeps its kind until another is chosen, as on
    // the card (the selector offers no quiz kind).
    contentType:
      draft.contentType ?? (saved.contentType as StudioLessonContentType),
    isPublished: draft.isPublished ?? saved.isPublished,
    isPreview: draft.isPreview ?? saved.isPreview,
    readingBody: draft.readingBody ?? saved.readingBody,
  };
  const draftState: LessonDraftState = {
    ...fields,
    // An emptied title is never sent: it stands for the saved one.
    title: nameOrSaved(fields.title, saved.title),
    contentMediaId: saved.contentMediaId,
    durationSeconds: lesson.durationSeconds,
    contents: saved.contents ?? lesson.contents,
  };
  const changes = buildLessonChanges(draftState, saved);

  const savedMediaByKind = useMemo<Record<LessonContentKind, string | null>>(
    () => ({
      video: serverMediaOf(saved, "video"),
      audio: serverMediaOf(saved, "audio"),
      image: serverMediaOf(saved, "image"),
      document: serverMediaOf(saved, "document"),
    }),
    [saved],
  );

  const pendingThumbnail = usePendingValue<string | null>("lesson.thumbnail", {
    label: "Thumbnail",
    server: saved.thumbnailMediaId,
  });
  const pendingVideo = usePendingValue<string | null>("lesson.content:video", {
    label: CONTENT_KIND_LABELS.video,
    server: savedMediaByKind.video,
  });
  const pendingAudio = usePendingValue<string | null>("lesson.content:audio", {
    label: CONTENT_KIND_LABELS.audio,
    server: savedMediaByKind.audio,
  });
  const pendingImage = usePendingValue<string | null>("lesson.content:image", {
    label: CONTENT_KIND_LABELS.image,
    server: savedMediaByKind.image,
  });
  const pendingDocument = usePendingValue<string | null>(
    "lesson.content:document",
    {
      label: CONTENT_KIND_LABELS.document,
      server: savedMediaByKind.document,
    },
  );

  const thumbnailMediaId =
    pendingThumbnail.value !== undefined
      ? pendingThumbnail.value
      : saved.thumbnailMediaId;
  const thumbnailDirty = thumbnailMediaId !== saved.thumbnailMediaId;

  const contentMediaByKind = useMemo<Record<LessonContentKind, string | null>>(
    () => ({
      video:
        pendingVideo.value !== undefined
          ? pendingVideo.value
          : savedMediaByKind.video,
      audio:
        pendingAudio.value !== undefined
          ? pendingAudio.value
          : savedMediaByKind.audio,
      image:
        pendingImage.value !== undefined
          ? pendingImage.value
          : savedMediaByKind.image,
      document:
        pendingDocument.value !== undefined
          ? pendingDocument.value
          : savedMediaByKind.document,
    }),
    [
      pendingAudio.value,
      pendingDocument.value,
      pendingImage.value,
      pendingVideo.value,
      savedMediaByKind,
    ],
  );

  const setThumbnailMediaId = useCallback(
    (mediaId: string | null) => pendingThumbnail.set(mediaId),
    [pendingThumbnail],
  );

  const setKindMediaId = useCallback(
    (kind: LessonContentKind, mediaId: string | null) => {
      if (kind === "video") pendingVideo.set(mediaId);
      else if (kind === "audio") pendingAudio.set(mediaId);
      else if (kind === "image") pendingImage.set(mediaId);
      else pendingDocument.set(mediaId);
    },
    [pendingAudio, pendingDocument, pendingImage, pendingVideo],
  );

  const pendingAttachments = useMemo(
    () =>
      CONTENT_KINDS.filter(
        (kind) => contentMediaByKind[kind] !== savedMediaByKind[kind],
      ).map((kind) => ({
        contentType: kind,
        mediaId: contentMediaByKind[kind],
      })),
    [contentMediaByKind, savedMediaByKind],
  );

  const dirty =
    !changes.isEmpty || thumbnailDirty || pendingAttachments.length > 0;

  // A field changed back to exactly what is saved (or saved elsewhere to
  // the same) is no longer a change. Compared as typed: a title is not
  // trimmed while it is being written. Not while Save runs: `saved` is
  // still the old lesson, so an Undo pressed then would be dropped and the
  // sent value would come back with "Saved".
  const { queueRename, state: pageSaveState } = usePageSave();
  const pageSaving = pageSaveState.kind === "saving";
  useEffect(() => {
    if (pageSaving) return;
    const same = (Object.keys(draft) as (keyof LessonPageFields)[]).filter(
      (field) => draft[field] === saved[field],
    );
    if (same.length === 0) return;
    setDraft((previous) => {
      const next = { ...previous };
      for (const field of same) {
        if (next[field] === saved[field]) delete next[field];
      }
      return next;
    });
  }, [draft, pageSaving, saved, setDraft]);

  const update = useCallback(
    (patch: Partial<LessonPageFields>) =>
      setDraft((previous) => ({ ...previous, ...patch })),
    [setDraft],
  );

  const { save: saveLesson, isSaving } = useLessonSave(courseId);
  const [problem, setProblem] = useState<LessonSaveProblem | null>(null);

  const savedTitleRef = useRef(saved.title);
  savedTitleRef.current = saved.title;
  /** An emptied title goes back to the saved name, with a line why. */
  const putBackSavedTitle = useCallback(() => {
    update({ title: savedTitleRef.current });
    setProblem({ kind: "error", message: EMPTY_NAME_MESSAGE });
  }, [setProblem, update]);

  // Notes that show the lesson's title: Save asks before renaming it. Its
  // own place in the curriculum is not elsewhere, so it never asks.
  const getThingUses = useGetThingUses(courseId);
  const renamedTo = fields.title.trim() || saved.title;
  useEffect(() => {
    const rename = {
      id: `lesson:${lesson.id}`,
      label: "Lesson",
      from: saved.title,
      to: renamedTo,
      group: "lesson",
      shownIn: async () => {
        const uses = await getThingUses("lesson", lesson.id);
        return { notes: uses.notes };
      },
    };
    queueRename(rename);
    // No clean-up when this editor goes: another editor of the same thing
    // may still send it, and Save asks only about renames it sends.
  }, [getThingUses, lesson.id, queueRename, renamedTo, saved.title]);
  const drafts = useEditorDrafts();
  const [historyReady, setHistoryReady] = useState(false);
  useEffect(() => {
    if (drafts ? drafts.ready : true) setHistoryReady(true);
  }, [drafts]);

  const unsavedPaths: string[] = [];
  if ("title" in changes.fields)
    unsavedPaths.push(LESSON_FIELD_KEPT.title.path);
  if ("description" in changes.fields)
    unsavedPaths.push(LESSON_FIELD_KEPT.description.path);
  if ("contentType" in changes.fields)
    unsavedPaths.push(LESSON_FIELD_KEPT.contentType.path);
  if ("isPublished" in changes.fields)
    unsavedPaths.push(LESSON_FIELD_KEPT.isPublished.path);
  if ("isPreview" in changes.fields)
    unsavedPaths.push(LESSON_FIELD_KEPT.isPreview.path);
  if (changes.readingChanged)
    unsavedPaths.push(LESSON_FIELD_KEPT.readingBody.path);
  if (thumbnailDirty) unsavedPaths.push("lesson.thumbnail");
  for (const attachment of pendingAttachments) {
    unsavedPaths.push(`lesson.content:${attachment.contentType}`);
  }

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const textRebaseRef = useRef<
    Partial<
      Record<"title" | "description" | "readingBody", (next: string) => void>
    >
  >({});

  const saveOutcome = async (): Promise<SaveOutcome> => {
    // Saved while the title box was empty: the saved name goes back.
    const emptyTitle = !fields.title.trim();
    if (!dirty) {
      if (emptyTitle) putBackSavedTitle();
      return { ok: true };
    }
    setProblem(null);
    // After clearing the last problem, so its line shows.
    if (emptyTitle) putBackSavedTitle();
    const result = await saveLesson(
      {
        lessonId: lesson.id,
        ...changes.fields,
        ...(thumbnailDirty ? { thumbnailMediaId } : {}),
        ...(pendingAttachments.length > 0
          ? { contentAttachments: pendingAttachments }
          : {}),
      },
      { detailsVersion: baseVersion, courseId },
    );
    if (!result.ok) {
      // A first step may have saved: its version is kept, so a retry is not
      // refused as a change made elsewhere. The changes stay on screen.
      rebase(result.detailsVersion);
      const changedElsewhere = "changedElsewhere" in result;
      const reason = changedElsewhere
        ? LESSON_CHANGED_MESSAGE
        : result.error.message || "The lesson could not be saved.";
      setProblem(
        changedElsewhere
          ? { kind: "changedElsewhere", message: reason }
          : { kind: "error", message: reason },
      );
      return { ok: false, reason, changedElsewhere };
    }
    if (
      pendingAttachments.some(
        (attachment) =>
          attachment.contentType === "video" ||
          attachment.contentType === saved.contentType,
      )
    ) {
      clearVideoPlaybackBootstrapCache();
    }
    if (result.detailsVersion !== undefined) {
      const { snapshot } = changes;
      setJustSaved({
        version: result.detailsVersion,
        fields: {
          title: snapshot.title,
          description: snapshot.description,
          contentType: snapshot.contentType,
          contentMediaId:
            snapshot.contentType === "quiz"
              ? snapshot.contentMediaId
              : contentMediaByKind[snapshot.contentType],
          thumbnailMediaId,
          contents: result.contents ?? saved.contents,
          isPublished: snapshot.isPublished,
          isPreview: snapshot.isPreview,
          readingBody: snapshot.readingBody,
        },
      });
    }
    // The picture and files sent show as saved now. Each unsaved one that
    // still equals what was sent then matches the server and is forgotten
    // by its own slot; one replaced during the save stays.
    if (thumbnailDirty || pendingAttachments.length > 0) {
      const server = savedFieldsOf(lesson);
      setSentMedia((previous) => ({
        thumbnail: thumbnailDirty
          ? {
              from: lesson.thumbnailMediaId ?? null,
              to: thumbnailMediaId,
            }
          : previous.thumbnail,
        kinds: {
          ...previous.kinds,
          ...Object.fromEntries(
            pendingAttachments.map((attachment) => [
              attachment.contentType,
              {
                from: serverMediaOf(server, attachment.contentType),
                to: attachment.mediaId,
              },
            ]),
          ),
        },
      }));
    }
    // Fields typed on during the save stay (and stay kept).
    const sent: Partial<LessonPageFields> = {};
    for (const name of Object.keys(draft) as (keyof LessonPageFields)[]) {
      (sent as Record<string, unknown>)[name] = fields[name];
    }
    // The server keeps a tidied copy (a trimmed title, a reading of only
    // spaces as none): a sent text the screen now follows is not a step.
    const { snapshot } = changes;
    const tidied = {
      title: snapshot.title,
      description: snapshot.description,
      readingBody: snapshot.readingBody,
    };
    for (const name of ["title", "description", "readingBody"] as const) {
      if (!(name in sent) || sent[name] === tidied[name]) continue;
      // Typed on during the save: the screen keeps that, the base too.
      if (draftRef.current[name] !== sent[name]) continue;
      textRebaseRef.current[name]?.(tidied[name]);
    }
    settleSaved(sent, result.detailsVersion);
    return { ok: true };
  };

  const saveOutcomeRef = useRef(saveOutcome);
  saveOutcomeRef.current = saveOutcome;

  const onlyDescriptionDirty =
    unsavedPaths.length === 1 &&
    unsavedPaths[0] === LESSON_FIELD_KEPT.description.path;

  useChangeGroup({
    id: "lesson",
    label: "Lesson details",
    part: onlyDescriptionDirty ? "description" : "content",
    order: 10,
    unsaved: unsavedPaths,
    problem: null,
    save: () => saveOutcomeRef.current(),
  });

  const titleHistory = useHistoryValue({
    path: LESSON_FIELD_KEPT.title.path,
    label: LESSON_FIELD_KEPT.title.label,
    part: "content",
    value: fields.title,
    // An undo to an empty title puts the saved name back instead.
    apply: (title) => (title.trim() ? update({ title }) : putBackSavedTitle()),
    kind: "text",
    server: saved.title,
    ready: historyReady,
  });
  const descriptionHistory = useHistoryValue({
    path: LESSON_FIELD_KEPT.description.path,
    label: LESSON_FIELD_KEPT.description.label,
    part: "description",
    value: fields.description,
    apply: (description) => update({ description }),
    kind: "text",
    server: saved.description,
    ready: historyReady,
  });
  const readingBodyHistory = useHistoryValue({
    path: LESSON_FIELD_KEPT.readingBody.path,
    label: LESSON_FIELD_KEPT.readingBody.label,
    part: "content",
    value: fields.readingBody,
    apply: (readingBody) => update({ readingBody }),
    kind: "text",
    server: saved.readingBody,
    ready: historyReady,
  });
  useHistoryValue({
    path: LESSON_FIELD_KEPT.contentType.path,
    label: LESSON_FIELD_KEPT.contentType.label,
    part: "content",
    value: fields.contentType,
    apply: (contentType) => update({ contentType }),
    kind: "step",
    server: saved.contentType as StudioLessonContentType,
    ready: historyReady,
  });
  useHistoryValue({
    path: LESSON_FIELD_KEPT.isPublished.path,
    label: LESSON_FIELD_KEPT.isPublished.label,
    part: "content",
    value: fields.isPublished,
    apply: (isPublished) => update({ isPublished }),
    kind: "step",
    server: saved.isPublished,
    ready: historyReady,
  });
  useHistoryValue({
    path: LESSON_FIELD_KEPT.isPreview.path,
    label: LESSON_FIELD_KEPT.isPreview.label,
    part: "content",
    value: fields.isPreview,
    apply: (isPreview) => update({ isPreview }),
    kind: "step",
    server: saved.isPreview,
    ready: historyReady,
  });
  useHistoryValue({
    path: "lesson.thumbnail",
    label: "Thumbnail",
    part: "content",
    value: thumbnailMediaId,
    apply: (next) => pendingThumbnail.set(next),
    kind: "step",
    server: saved.thumbnailMediaId,
    ready: historyReady,
  });
  useHistoryValue({
    path: "lesson.content:video",
    label: CONTENT_KIND_LABELS.video,
    part: "content",
    value: contentMediaByKind.video,
    apply: (next) => pendingVideo.set(next),
    kind: "step",
    server: savedMediaByKind.video,
    ready: historyReady,
  });
  useHistoryValue({
    path: "lesson.content:audio",
    label: CONTENT_KIND_LABELS.audio,
    part: "content",
    value: contentMediaByKind.audio,
    apply: (next) => pendingAudio.set(next),
    kind: "step",
    server: savedMediaByKind.audio,
    ready: historyReady,
  });
  useHistoryValue({
    path: "lesson.content:image",
    label: CONTENT_KIND_LABELS.image,
    part: "content",
    value: contentMediaByKind.image,
    apply: (next) => pendingImage.set(next),
    kind: "step",
    server: savedMediaByKind.image,
    ready: historyReady,
  });
  useHistoryValue({
    path: "lesson.content:document",
    label: CONTENT_KIND_LABELS.document,
    part: "content",
    value: contentMediaByKind.document,
    apply: (next) => pendingDocument.set(next),
    kind: "step",
    server: savedMediaByKind.document,
    ready: historyReady,
  });

  textRebaseRef.current = {
    title: titleHistory.rebase,
    description: descriptionHistory.rebase,
    readingBody: readingBodyHistory.rebase,
  };

  const save = async (): Promise<boolean> => (await saveOutcome()).ok;

  return {
    /** What the fields hold on screen. */
    fields,
    /** The lesson as saved (or just saved). */
    saved,
    update,
    thumbnailMediaId,
    setThumbnailMediaId,
    contentMediaByKind,
    savedContentMediaByKind: savedMediaByKind,
    setKindMediaId,
    dirty,
    /** Which parts hold unsaved changes. */
    dirtyParts: {
      title: "title" in changes.fields,
      content:
        "contentType" in changes.fields ||
        "contentMediaId" in changes.fields ||
        "isPublished" in changes.fields ||
        "isPreview" in changes.fields ||
        changes.readingChanged ||
        thumbnailDirty ||
        pendingAttachments.length > 0,
      description: "description" in changes.fields,
    },
    save,
    isSaving,
    problem,
    dismissProblem: () => setProblem(null),
  };
}
