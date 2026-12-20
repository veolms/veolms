import { isAllowedNoteLink, noteEmbedProviderForUrl } from "@veolms/contracts";
import { setBlockAttrs } from "../layoutTargets";
import {
  EMBED_ADDRESS_PROBLEM,
  LINK_ADDRESS_PROBLEM,
  withScheme,
} from "../noteAddresses";
import { CommitField, Field, FIELD_CLASS, TEXTAREA_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** An embed's address (the provider follows from it). */
export function EmbedSettings({ editor, target }: BlockSettingsProps) {
  return (
    <SettingsGroup title="Embed">
      <CommitField
        label="Address"
        value={(target.node.attrs.url as string) ?? ""}
        maxLength={2048}
        placeholder="https://www.youtube.com/watch?v=…"
        onCommit={(typed) => {
          const url = typed.trim();
          const provider = noteEmbedProviderForUrl(url);
          if (!provider) {
            return EMBED_ADDRESS_PROBLEM;
          }
          setBlockAttrs(editor, target.pos, { url, provider });
          return null;
        }}
      />
      <SettingsHint>
        Press Enter or leave the field to use the address.
      </SettingsHint>
    </SettingsGroup>
  );
}

/** A bookmark's address, title and description. */
export function BookmarkSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  return (
    <SettingsGroup title="Bookmark">
      <CommitField
        label="Address"
        value={(attrs.url as string) ?? ""}
        maxLength={2048}
        placeholder="https://"
        onCommit={(typed) => {
          const url = withScheme(typed.trim());
          if (!isAllowedNoteLink(url)) {
            return LINK_ADDRESS_PROBLEM;
          }
          set({ url });
          return null;
        }}
      />
      <Field label="Title">
        <input
          value={(attrs.title as string) ?? ""}
          maxLength={500}
          onChange={(event) => set({ title: event.target.value })}
          className={FIELD_CLASS}
        />
      </Field>
      <Field label="Description">
        <textarea
          value={(attrs.description as string) ?? ""}
          maxLength={2000}
          onChange={(event) => set({ description: event.target.value })}
          className={TEXTAREA_CLASS}
        />
      </Field>
    </SettingsGroup>
  );
}
