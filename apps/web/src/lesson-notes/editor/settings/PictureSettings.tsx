import type {
  NoteImageAlign,
  NoteInline,
  NoteTimelinePicture,
} from "@veolms/contracts";
import { useChoosePicture } from "../extensions/ideaViews";
import { setBlockAttrs } from "../layoutTargets";
import { followBlock, PICTURE_NOT_PLACED } from "./commands";
import {
  CaptionField,
  ChoiceButtons,
  Field,
  FIELD_CLASS,
  SMALL_BUTTON_CLASS,
} from "./fields";
import {
  SettingsGroup,
  useSettingsNotice,
  type BlockSettingsProps,
} from "./SettingsGroup";

const ALIGNS = [
  ["left", "Left"],
  ["center", "Centre"],
  ["right", "Right"],
] as const;

/** The file attributes a picked picture gives a picture block. */
export function pictureFileAttrs(picture: NoteTimelinePicture) {
  return {
    mediaId: "mediaId" in picture ? picture.mediaId : null,
    svg: "svg" in picture ? picture.svg : null,
  };
}

/** A picture's file, width, alignment, description and caption. */
export function PictureSettings({ editor, target }: BlockSettingsProps) {
  const choosePicture = useChoosePicture();
  const say = useSettingsNotice();
  const { attrs } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  const width = Number(attrs.width) || 1;
  const alt = (attrs.alt as string) ?? "";
  const replace = () => {
    if (!choosePicture) return;
    // The upload takes a while: the picture block is followed through
    // what the author changes meanwhile, so it lands on the same block.
    const block = followBlock(editor, target.pos);
    choosePicture(
      (picture) => {
        const at = block.at();
        if (editor.isDestroyed || !editor.isEditable) return;
        const node = at === null ? null : editor.state.doc.nodeAt(at);
        if (at === null || !node) {
          say(PICTURE_NOT_PLACED);
          return;
        }
        setBlockAttrs(editor, at, {
          ...pictureFileAttrs(picture),
          alt: (node.attrs.alt as string) || picture.alt,
        });
      },
      // Picked, cancelled or failed: the block is no longer followed.
      block.stop,
    );
  };
  return (
    <SettingsGroup title="Picture">
      {choosePicture ? (
        <button
          type="button"
          onClick={replace}
          className={`${SMALL_BUTTON_CLASS} self-start`}
        >
          Replace picture
        </button>
      ) : null}
      <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
        Width: {Math.round(width * 100)}%
        <input
          type="range"
          min={10}
          max={100}
          step={5}
          value={Math.round(width * 100)}
          onChange={(event) => set({ width: Number(event.target.value) / 100 })}
          className="accent-(--accent)"
        />
      </label>
      <ChoiceButtons<NoteImageAlign>
        label="Align"
        value={(attrs.align as NoteImageAlign) ?? "center"}
        options={ALIGNS}
        onChange={(align) => set({ align })}
      />
      <Field label="Description for screen readers">
        <input
          value={alt}
          maxLength={500}
          onChange={(event) => set({ alt: event.target.value })}
          className={FIELD_CLASS}
        />
      </Field>
      <CaptionField
        caption={(attrs.caption as NoteInline[] | null) ?? null}
        onChange={(caption) => set({ caption })}
      />
    </SettingsGroup>
  );
}
