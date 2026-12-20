import type { Icon } from "@phosphor-icons/react";
import { BookmarkIcon as Bookmark } from "@phosphor-icons/react/Bookmark";
import { CaretCircleRightIcon as CaretCircleRight } from "@phosphor-icons/react/CaretCircleRight";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { CodeBlockIcon as CodeBlock } from "@phosphor-icons/react/CodeBlock";
import { ColumnsIcon as Columns } from "@phosphor-icons/react/Columns";
import { CubeIcon as Cube } from "@phosphor-icons/react/Cube";
import { FrameCornersIcon as FrameCorners } from "@phosphor-icons/react/FrameCorners";
import { ImageIcon as ImageGlyph } from "@phosphor-icons/react/Image";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import { MathOperationsIcon as MathOperations } from "@phosphor-icons/react/MathOperations";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { ParagraphIcon as Paragraph } from "@phosphor-icons/react/Paragraph";
import { PathIcon as Path } from "@phosphor-icons/react/Path";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import { QuotesIcon as Quotes } from "@phosphor-icons/react/Quotes";
import { TableIcon as Table } from "@phosphor-icons/react/Table";
import { TextHOneIcon as TextHOne } from "@phosphor-icons/react/TextHOne";
import type { EditorState } from "@tiptap/pm/state";
import { useEditorState, type Editor } from "@tiptap/react";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { IconTile } from "../../../components/lesson-editor/IconTile";
import {
  PART_ICONS,
  PART_TILE_COLOURS,
  type TileColour,
} from "../../../components/lesson-editor/partIdentity";
import { settingsTargets, type SettingsTarget } from "./settingsTargets";

interface BlockLook {
  name: string;
  icon: Icon;
  colour: TileColour;
}

/** The innermost block's name, icon and tile colour, as its settings group names it. */
function lookOf(target: SettingsTarget | undefined): BlockLook {
  const sky = (name: string, icon: Icon): BlockLook => ({
    name,
    icon,
    colour: "sky",
  });
  if (!target) return sky("No block", Cube);
  switch (target.kind) {
    case "text":
      return target.node.type.name === N.blockquote
        ? sky("Quote", Quotes)
        : sky("Paragraph", Paragraph);
    case "heading":
      return sky("Heading", TextHOne);
    case "toggle":
      return sky("Toggle", CaretCircleRight);
    case "list":
      return sky("List", ListBullets);
    case "listItem":
      return sky("List item", ListBullets);
    case "idea":
      return sky("Idea", Sparkle);
    case "timeline":
      return sky("Timeline", Path);
    case "callout":
      return sky("Callout", Info);
    case "code":
      return sky("Code", CodeBlock);
    case "table":
      return sky("Table", Table);
    case "columns":
      return sky("Columns", Columns);
    case "picture":
      return sky("Picture", ImageGlyph);
    case "embed":
      return sky("Embed", FrameCorners);
    case "bookmark":
      return sky("Bookmark", Bookmark);
    case "math":
      return sky("Equation", MathOperations);
    case "quiz":
      return {
        name: "Check yourself",
        icon: PART_ICONS.quiz,
        colour: PART_TILE_COLOURS.quiz,
      };
    case "lab":
      return { name: "Lab", icon: Code, colour: "green" };
    case "plain":
      return target.node.type.name === N.horizontalRule
        ? sky("Divider", Minus)
        : sky("Table of contents", ListBullets);
  }
}

/** Drawn again only when the note or the selection changes. */
function sameState(a: EditorState, b: EditorState | null): boolean {
  return b !== null && a.doc === b.doc && a.selection.eq(b.selection);
}

/**
 * The top of the Block tab: a tile and the name of the block the cursor is
 * in (the innermost one that has settings), with one line that says so.
 */
export function BlockHead({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => current.state,
    equalityFn: sameState,
  });
  const look = lookOf(settingsTargets(state)[0]);
  return (
    <div className="flex items-center gap-2.5">
      <IconTile colour={look.colour} icon={look.icon} size="sm" />
      <div className="min-w-0">
        <p className="m-0 truncate text-[0.84375rem] font-bold text-(--text)">
          {look.name}
        </p>
        <p className="m-0 text-xs text-(--muted)">
          The block your cursor is in.
        </p>
      </div>
    </div>
  );
}
