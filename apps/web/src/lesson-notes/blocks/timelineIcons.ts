import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import { DevicesIcon } from "@phosphor-icons/react/Devices";
import { FlagIcon } from "@phosphor-icons/react/Flag";
import { GitForkIcon } from "@phosphor-icons/react/GitFork";
import { GitMergeIcon } from "@phosphor-icons/react/GitMerge";
import { PackageIcon } from "@phosphor-icons/react/Package";
import { RocketLaunchIcon } from "@phosphor-icons/react/RocketLaunch";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { UserIcon } from "@phosphor-icons/react/User";
import { UserSwitchIcon } from "@phosphor-icons/react/UserSwitch";
import { UsersThreeIcon } from "@phosphor-icons/react/UsersThree";
import type { TimelineIcon } from "@veolms/contracts";

/** The icon of each timeline event kind, and the name the picker shows. */
export const TIMELINE_ICON: Record<
  TimelineIcon,
  { Icon: PhosphorIcon; label: string }
> = {
  start: { Icon: TerminalWindowIcon, label: "Start" },
  release: { Icon: RocketLaunchIcon, label: "Release" },
  package: { Icon: PackageIcon, label: "Package" },
  platform: { Icon: DevicesIcon, label: "New platform" },
  person: { Icon: UserIcon, label: "A person" },
  handover: { Icon: UserSwitchIcon, label: "New lead" },
  fork: { Icon: GitForkIcon, label: "Fork" },
  merge: { Icon: GitMergeIcon, label: "Merge" },
  group: { Icon: UsersThreeIcon, label: "Group or foundation" },
  milestone: { Icon: FlagIcon, label: "Milestone" },
};
