import type { EditorState } from "@tiptap/pm/state";
import { useEditorState, type Editor } from "@tiptap/react";
import { CalloutSettings } from "./CalloutSettings";
import { CodeSettings } from "./CodeSettings";
import { ColumnsSettings } from "./ColumnsSettings";
import { BookmarkSettings, EmbedSettings } from "./EmbedBookmarkSettings";
import { IdeaSettings } from "./IdeaSettings";
import { LabSettings } from "./LabSettings";
import { ListItemSettings, ListSettings } from "./ListSettings";
import { MathSettings } from "./MathSettings";
import { OutlineSettings } from "./OutlineSettings";
import { PictureSettings } from "./PictureSettings";
import { QuizSettings } from "./QuizSettings";
import { SettingsHint } from "./SettingsGroup";
import {
  isPlainText,
  settingsTargets,
  type SettingsTarget,
} from "./settingsTargets";
import { TableSettings } from "./TableSettings";
import { HeadingSettings, TextSettings, ToggleSettings } from "./TextSettings";
import { TimelineSettings } from "./TimelineSettings";

export interface NotesSettingsPanelProps {
  editor: Editor;
  /** Opens the quiz a Check yourself block shows, to edit it beside the note. */
  onEditQuiz: (quizId: string) => void;
  /** Opens the lab a lab block shows, to edit it beside the note. */
  onEditLab: (assignmentId: string) => void;
  /** Opens the picker to point the chosen quiz or lab block at another one. */
  onChangeLink: (kind: "quiz" | "lab") => void;
}

/** Drawn again only when the note or the selection changes. */
function sameState(a: EditorState, b: EditorState | null): boolean {
  return b !== null && a.doc === b.doc && a.selection.eq(b.selection);
}

function TargetSettings({
  target,
  ...props
}: NotesSettingsPanelProps & { target: SettingsTarget }) {
  const { editor, onEditQuiz, onEditLab, onChangeLink } = props;
  const block = { editor, target };
  switch (target.kind) {
    case "text":
      return <TextSettings {...block} />;
    case "heading":
      return <HeadingSettings {...block} />;
    case "toggle":
      return <ToggleSettings {...block} />;
    case "list":
      return <ListSettings {...block} />;
    case "listItem":
      return <ListItemSettings {...block} />;
    case "idea":
      return (
        <IdeaSettings
          {...block}
          onEditQuiz={onEditQuiz}
          onEditLab={onEditLab}
        />
      );
    case "timeline":
      return <TimelineSettings {...block} />;
    case "callout":
      return <CalloutSettings {...block} />;
    case "code":
      return <CodeSettings {...block} />;
    case "table":
      return <TableSettings {...block} />;
    case "columns":
      return <ColumnsSettings {...block} />;
    case "picture":
      return <PictureSettings {...block} />;
    case "embed":
      return <EmbedSettings {...block} />;
    case "bookmark":
      return <BookmarkSettings {...block} />;
    case "math":
      return <MathSettings {...block} />;
    case "quiz":
      return (
        <QuizSettings
          {...block}
          onEditQuiz={onEditQuiz}
          onChangeQuiz={() => onChangeLink("quiz")}
        />
      );
    case "lab":
      return (
        <LabSettings
          {...block}
          onEditLab={onEditLab}
          onChangeLab={() => onChangeLink("lab")}
        />
      );
    case "plain":
      return (
        <SettingsHint>
          {target.node.type.name === "horizontalRule"
            ? "A divider has no settings."
            : "The table of contents lists the note's ideas and headings. It has no settings."}
        </SettingsHint>
      );
  }
}

/**
 * The settings of the block the cursor is in, and of the blocks around it
 * (innermost first), for every field the note format keeps. In plain text
 * it shows the note's outline instead. Every change is one step of the
 * editor's history.
 */
export function NotesSettingsPanel(props: NotesSettingsPanelProps) {
  const { editor } = props;
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => current.state,
    equalityFn: sameState,
  });
  const targets = settingsTargets(state);
  const plain = isPlainText(targets);
  return (
    <div className="flex flex-col gap-3 text-sm">
      {targets.map((target) => (
        <TargetSettings
          key={`${target.kind}@${target.pos}`}
          target={target}
          {...props}
        />
      ))}
      {plain ? <OutlineSettings editor={editor} /> : null}
    </div>
  );
}
