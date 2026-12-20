import type { Icon } from "@phosphor-icons/react";
import { BookOpenIcon } from "@phosphor-icons/react/BookOpen";
import { LightningIcon } from "@phosphor-icons/react/Lightning";
import { ListBulletsIcon } from "@phosphor-icons/react/ListBullets";
import { LockKeyIcon } from "@phosphor-icons/react/LockKey";
import { PuzzlePieceIcon } from "@phosphor-icons/react/PuzzlePiece";
import { TagIcon } from "@phosphor-icons/react/Tag";
import type { TileColour } from "../../components/lesson-editor/partIdentity";
import type { CourseEditorStepId } from "../courseEditorRouting";

/** The parts of a course the Edit course page shows, in their order. */
export const COURSE_PARTS: readonly {
  id: CourseEditorStepId;
  label: string;
  colour: TileColour;
  icon: Icon;
  purpose: string;
}[] = [
  {
    id: "basics",
    label: "Basics",
    colour: "sky",
    icon: BookOpenIcon,
    purpose: "What learners read before they join",
  },
  {
    id: "curriculum",
    label: "Curriculum",
    colour: "violet",
    icon: ListBulletsIcon,
    purpose: "Sections and lessons, in the order learners see them",
  },
  {
    id: "access-rules",
    label: "Access Rules",
    colour: "amber",
    icon: LockKeyIcon,
    purpose: "Who can open the course, and for how long",
  },
  {
    id: "pricing",
    label: "Pricing",
    colour: "green",
    icon: TagIcon,
    purpose: "What the course costs and how it is sold",
  },
  {
    id: "extras",
    label: "Extras",
    colour: "teal",
    icon: PuzzlePieceIcon,
    purpose: "Certificates, course highlights and notifications",
  },
  {
    id: "publish",
    label: "Publish",
    colour: "indigo",
    icon: LightningIcon,
    purpose: "Check the course, then put it live",
  },
];
