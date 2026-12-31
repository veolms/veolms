import { TEAM_TITLE_MAX_LENGTH, type TeamMember } from "@veolms/contracts";
import { useState, type ReactNode } from "react";
import { Button } from "../../components/Button";
import { SidePanelHeader, UnsavedPanelGuard } from "../../components/SidePanel";
import {
  useSetTeamMemberRoles,
  useSetTeamMemberTitle,
  useUpdateTeamInvitationRoles,
} from "../../services/team";
import { TEAM_DEFAULT_BADGE } from "../teamBadge";
import type { ToastMessage } from "../../ToastNotification";
import { RolePicker } from "../RolePicker";
import {
  FieldLabel,
  inputClassName,
  PanelBody,
  PanelFooter,
  PersonAvatar,
} from "../TeamBits";
import { useTeamAccess } from "../useTeamAccess";
import { askFirst } from "../../shell/askFirst";

/** Whose roles change: a member, or an invitation not yet taken up. */
export type RolesHolder = Pick<
  TeamMember,
  | "userId"
  | "invitationId"
  | "name"
  | "email"
  | "avatarUrl"
  | "status"
  | "roles"
> & { title?: string | null };

/** The same roles in any order are the same text. */
const idList = (ids: readonly string[]) => [...ids].sort().join(" ");

/**
 * A field that takes on what is saved until it is edited: a change made by
 * someone else is shown, and never sent back as this person's own.
 */
function useFollowing(saved: string) {
  const [field, setField] = useState({ saved, value: saved });
  if (field.saved !== saved)
    setField({
      saved,
      value: field.value.trim() === field.saved.trim() ? saved : field.value,
    });
  const set = (value: string) => setField((now) => ({ ...now, value }));
  return [field.value, set] as const;
}

/**
 * Change a member's roles and title, or the roles an invitation will grant.
 * The title is their badge in chat, discussions and profile. Drawn in the
 * `SidePanel` of the list it was opened from.
 */
export function EditRolesPanel({
  member,
  heading,
  details,
  onSaved,
  onCancel,
  leaves,
  setNotice,
}: {
  member: RolesHolder;
  /** The panel's title, when it is not about the roles alone. */
  heading?: string;
  /** More about the person, above the fields. */
  details?: ReactNode;
  onSaved?: () => void;
  /** Goes back to what the panel showed before; left out, there is no Cancel. */
  onCancel?: () => void;
  /** True while the panel closes without asking about unsaved changes. */
  leaves?: () => boolean;
  setNotice?: (message: ToastMessage) => void;
}) {
  const savedRoles = idList(member.roles.map((role) => role.id));
  const [roleList, setRoleList] = useFollowing(savedRoles);
  const roleIds = roleList ? roleList.split(" ") : [];
  const savedTitle = member.title ?? "";
  const [title, setTitle] = useFollowing(savedTitle);
  const [error, setError] = useState<string | null>(null);
  const { can } = useTeamAccess();
  const setMemberRoles = useSetTeamMemberRoles();
  const setMemberTitle = useSetTeamMemberTitle();
  const updateInvitation = useUpdateTeamInvitationRoles();
  const pending =
    setMemberRoles.isPending ||
    setMemberTitle.isPending ||
    updateInvitation.isPending;
  const rolesChanged = roleList !== savedRoles;
  const titleChanged = title.trim() !== savedTitle.trim();
  const name = member.name || member.email;
  const removes = roleIds.length === 0;
  // Every role taken away is taking them off the team: team.remove's.
  const blocked = removes && (!member.userId || !can("team.remove"));

  const save = async () => {
    setError(null);
    try {
      if (member.userId) {
        if (rolesChanged) {
          await setMemberRoles.mutateAsync({ userId: member.userId, roleIds });
        }
        // Off the team, the title goes too (the server clears it).
        if (titleChanged && !removes) {
          await setMemberTitle.mutateAsync({
            userId: member.userId,
            title: title.trim(),
          });
        }
      } else if (member.invitationId) {
        await updateInvitation.mutateAsync({
          invitationId: member.invitationId,
          roleIds,
        });
      }
      setNotice?.({
        type: "success",
        message:
          member.userId && titleChanged && !rolesChanged
            ? `Title for ${name} saved.`
            : `Roles for ${name} saved.`,
      });
      onSaved?.();
    } catch (cause) {
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
    }
  };

  return (
    <>
      <UnsavedPanelGuard
        unsaved={rolesChanged || titleChanged}
        allows={leaves}
      />
      <SidePanelHeader
        title={
          heading ?? (member.userId ? "Edit roles and title" : "Change roles")
        }
      />
      <PanelBody>
        <div className="mb-6 flex items-center gap-3">
          <PersonAvatar
            name={member.name}
            email={member.email}
            avatarUrl={member.avatarUrl}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-(--text)">
              {name}
            </span>
            <span className="block truncate font-mono text-xs text-(--muted)">
              {member.status === "awaiting_sign_in"
                ? "Waiting for first sign-in"
                : member.email}
            </span>
          </span>
        </div>
        {details}
        {member.userId ? (
          <div className="mb-6">
            <FieldLabel
              htmlFor={`team-title-${member.userId}`}
              hint={`Shown beside their name in chat, discussions and profile. Leave empty to show "${TEAM_DEFAULT_BADGE}".`}
            >
              Title
            </FieldLabel>
            <input
              id={`team-title-${member.userId}`}
              type="text"
              value={title}
              maxLength={TEAM_TITLE_MAX_LENGTH}
              placeholder="e.g. Lead Engineer, Mentor, Teaching Assistant"
              autoComplete="off"
              disabled={removes}
              onChange={(event) => setTitle(event.target.value)}
              className={inputClassName}
            />
            <p className="mt-1 text-right text-xs text-(--muted)">
              {title.trim().length}/{TEAM_TITLE_MAX_LENGTH}
            </p>
          </div>
        ) : null}
        <FieldLabel
          hint={
            member.userId
              ? "Taking every role away takes them off the team."
              : "Pick at least one role."
          }
        >
          Roles
        </FieldLabel>
        <RolePicker
          selected={roleIds}
          onChange={(ids) => setRoleList(idList(ids))}
          idPrefix={`edit-role-${member.userId ?? member.invitationId}`}
        />
        {error ? (
          <p role="alert" className="mt-4 text-sm text-rose-500">
            {error}
          </p>
        ) : null}
      </PanelBody>
      <PanelFooter>
        {onCancel ? (
          <Button
            elevation="flat"
            motion="static"
            variant="quiet"
            onClick={onCancel}
          >
            Cancel
          </Button>
        ) : null}
        <Button
          elevation="flat"
          motion="static"
          variant={removes ? "danger" : "primary"}
          disabled={
            pending ||
            blocked ||
            (member.userId ? !rolesChanged && !titleChanged : false)
          }
          onClick={() => {
            if (removes)
              askFirst(
                {
                  title: `Remove ${name} from the team?`,
                  description:
                    "They lose every team role now. You can add them again later.",
                  confirmLabel: "Remove",
                },
                () => void save(),
              );
            else void save();
          }}
        >
          {pending
            ? "Saving…"
            : removes
              ? "Remove from team"
              : member.userId
                ? "Save"
                : "Save roles"}
        </Button>
      </PanelFooter>
    </>
  );
}
