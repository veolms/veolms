import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { FilmStripIcon as FilmStrip } from "@phosphor-icons/react/FilmStrip";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  createTranscodingProfileRequestSchema,
  type TranscodingProfile,
} from "@veolms/contracts";
import { useState } from "react";
import { ElevatedCard } from "../../components/ElevatedCard";
import { getApiError } from "../../lib/api-error";
import {
  useCreateTranscodingProfile,
  useDeleteTranscodingProfile,
  useUpdateTranscodingProfile,
} from "../../services/media-processing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import {
  chipClassName,
  inputClassName,
  rowDividerClassName,
  RowMenu,
  StatusChip,
  tableHeaderClassName,
  type RowMenuItem,
} from "../../team/TeamBits";
import { encoderSummary, enabledQualities } from "./transcodingOptions";
import { useCanUpdateMediaProcessingSettings } from "./videoProcessingControls";

/** Built-ins first, in their own order; then Advanced profiles by name. */
function sortProfiles(profiles: readonly TranscodingProfile[]) {
  const builtins = profiles.filter((profile) => profile.kind === "builtin");
  const advanced = profiles
    .filter((profile) => profile.kind === "advanced")
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...builtins, ...advanced];
}

const duplicateName = (name: string) => `${name} (Advanced)`.slice(0, 80);

/**
 * Every profile, with the site profile marked: Edit opens the editor, and
 * the row's menu duplicates a profile as Advanced, hides or shows a
 * built-in, or deletes an Advanced one.
 */
export function TranscodingProfileList({
  profiles,
  siteProfileId,
  onEdit,
  setNotice,
}: {
  profiles: readonly TranscodingProfile[];
  siteProfileId: string;
  onEdit: (id: string) => void;
  setNotice?: (message: string) => void;
}) {
  const canChange = useCanUpdateMediaProcessingSettings();
  const create = useCreateTranscodingProfile();
  const update = useUpdateTranscodingProfile();
  const remove = useDeleteTranscodingProfile();
  const [duplicating, setDuplicating] = useState<TranscodingProfile | null>(
    null,
  );
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<TranscodingProfile | null>(null);

  const report = (error: unknown) =>
    setNotice?.(getApiError(error).message || "The change could not be saved.");

  const setHidden = (profile: TranscodingProfile, isHidden: boolean) =>
    update.mutate(
      { id: profile.id, changes: { isHidden } },
      {
        onSuccess: () =>
          setNotice?.(
            isHidden
              ? `${profile.name} is hidden from the site profile picker.`
              : `${profile.name} is offered in the site profile picker again.`,
          ),
        onError: report,
      },
    );

  const nameRequest = duplicating
    ? createTranscodingProfileRequestSchema.safeParse({
        fromProfileId: duplicating.id,
        name: newName,
      })
    : null;

  const menuItems = (profile: TranscodingProfile): RowMenuItem[] => {
    // Changing profiles takes platform.settings.update; others only look.
    if (!canChange) return [];
    const isSite = profile.id === siteProfileId;
    const items: RowMenuItem[] = [
      {
        label: "Duplicate as Advanced",
        icon: Copy,
        onSelect: () => {
          create.reset();
          setNewName(duplicateName(profile.name));
          setDuplicating(profile);
        },
      },
    ];
    if (profile.kind === "builtin") {
      items.push(
        profile.isHidden
          ? {
              label: "Show",
              icon: Eye,
              onSelect: () => setHidden(profile, false),
            }
          : {
              label: isSite ? "Hide (it is the site profile)" : "Hide",
              icon: EyeSlash,
              disabled: isSite,
              onSelect: () => setHidden(profile, true),
            },
      );
    } else {
      items.push({
        label: isSite ? "Delete (it is the site profile)" : "Delete",
        icon: Trash,
        danger: true,
        separated: true,
        disabled: isSite,
        onSelect: () => {
          remove.reset();
          setDeleting(profile);
        },
      });
    }
    return items;
  };

  return (
    <>
      <ElevatedCard as="div" className="overflow-hidden">
        <table className="w-full border-collapse text-left text-sm">
          <thead className={tableHeaderClassName}>
            <tr>
              <th scope="col" className="px-5 py-3">
                Profile
              </th>
              <th scope="col" className="hidden px-3 py-3 md:table-cell">
                Qualities
              </th>
              <th scope="col" className="hidden px-3 py-3 lg:table-cell">
                Encoder
              </th>
              <th scope="col" className="w-28 px-3 py-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sortProfiles(profiles).map((profile) => (
              <tr key={profile.id} className={rowDividerClassName}>
                <td className="px-5 py-3.5 align-top">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <FilmStrip
                      size={18}
                      weight="duotone"
                      aria-hidden="true"
                      className="shrink-0 text-(--muted)"
                    />
                    <span className="font-semibold text-(--text)">
                      {profile.name}
                    </span>
                    <span className={chipClassName}>
                      {profile.kind === "builtin" ? "Built-in" : "Advanced"}
                    </span>
                    {profile.id === siteProfileId ? (
                      <StatusChip tone="accent">Site profile</StatusChip>
                    ) : null}
                    {profile.isHidden ? (
                      <StatusChip tone="neutral">Hidden</StatusChip>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-(--muted) md:hidden">
                    {enabledQualities(profile)}
                  </p>
                </td>
                <td className="hidden px-3 py-3.5 align-top text-(--text-secondary) md:table-cell">
                  {enabledQualities(profile)}
                </td>
                <td className="hidden px-3 py-3.5 align-top text-(--text-secondary) lg:table-cell">
                  {encoderSummary(profile.encoder)}
                </td>
                <td className="px-3 py-2.5 align-top">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => onEdit(profile.id)}
                      aria-label={`${canChange ? "Edit" : "View"} ${profile.name}`}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text)"
                    >
                      <PencilSimple
                        size={15}
                        weight="bold"
                        aria-hidden="true"
                      />
                      {canChange ? "Edit" : "View"}
                    </button>
                    {canChange ? (
                      <RowMenu
                        label={`More actions for ${profile.name}`}
                        title={profile.name}
                        items={menuItems(profile)}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ElevatedCard>

      <ConfirmActionModal
        id="transcoding-profile-duplicate"
        isOpen={duplicating !== null}
        isPending={create.isPending}
        confirmDisabled={!nameRequest?.success}
        onClose={() => setDuplicating(null)}
        onConfirm={() => {
          if (!nameRequest?.success) return;
          create.mutate(nameRequest.data, {
            onSuccess: (profile) => {
              setDuplicating(null);
              setNotice?.(`${profile.name} created.`);
              onEdit(profile.id);
            },
          });
        }}
        icon={Copy}
        title="Duplicate as Advanced"
        description={
          <>
            A copy of {duplicating?.name} whose sizes, bitrates and encoder
            options can all be changed.
            {create.isError ? (
              <span role="alert" className="mt-2 block text-rose-500">
                {getApiError(create.error).message}
              </span>
            ) : null}
          </>
        }
        cancelLabel="Cancel"
        confirmLabel="Create profile"
        pendingLabel="Creating…"
      >
        <label
          htmlFor="transcoding-profile-duplicate-name"
          className="mb-1.5 block text-[13px] font-medium text-(--text)"
        >
          Name
        </label>
        <input
          id="transcoding-profile-duplicate-name"
          type="text"
          value={newName}
          maxLength={80}
          onChange={(event) => setNewName(event.target.value)}
          className={inputClassName}
        />
      </ConfirmActionModal>

      <ConfirmActionModal
        id="transcoding-profile-delete"
        isOpen={deleting !== null}
        isPending={remove.isPending}
        tone="danger"
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          const { id, name } = deleting;
          remove.mutate(id, {
            onSuccess: () => {
              setDeleting(null);
              setNotice?.(`${name} deleted.`);
            },
          });
        }}
        icon={Trash}
        title={`Delete ${deleting?.name ?? "profile"}?`}
        description={
          <>
            Videos already made with it keep their qualities. This cannot be
            undone.
            {remove.isError ? (
              <span role="alert" className="mt-2 block text-rose-500">
                {getApiError(remove.error).message}
              </span>
            ) : null}
          </>
        }
        cancelLabel="Cancel"
        confirmLabel="Delete profile"
        pendingLabel="Deleting…"
      />
    </>
  );
}
