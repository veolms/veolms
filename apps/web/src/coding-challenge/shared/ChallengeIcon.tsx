import type { ChallengeIcon as IconName } from "@veolms/contracts";
import type { Icon, IconProps } from "@phosphor-icons/react";
import { createElement } from "react";
import { ArrowsInLineHorizontalIcon } from "@phosphor-icons/react/ArrowsInLineHorizontal";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/ArrowUUpLeft";
import { BookIcon } from "@phosphor-icons/react/Book";
import { BracketsSquareIcon } from "@phosphor-icons/react/BracketsSquare";
import { BugIcon } from "@phosphor-icons/react/Bug";
import { ChartBarHorizontalIcon } from "@phosphor-icons/react/ChartBarHorizontal";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { CoinsIcon } from "@phosphor-icons/react/Coins";
import { FlowArrowIcon } from "@phosphor-icons/react/FlowArrow";
import { GaugeIcon } from "@phosphor-icons/react/Gauge";
import { GraphIcon } from "@phosphor-icons/react/Graph";
import { GridNineIcon } from "@phosphor-icons/react/GridNine";
import { HashIcon } from "@phosphor-icons/react/Hash";
import { LinkIcon } from "@phosphor-icons/react/Link";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { MapTrifoldIcon } from "@phosphor-icons/react/MapTrifold";
import { QueueIcon } from "@phosphor-icons/react/Queue";
import { RankingIcon } from "@phosphor-icons/react/Ranking";
import { RowsIcon } from "@phosphor-icons/react/Rows";
import { SigmaIcon } from "@phosphor-icons/react/Sigma";
import { SortAscendingIcon } from "@phosphor-icons/react/SortAscending";
import { StackIcon } from "@phosphor-icons/react/Stack";
import { TextAaIcon } from "@phosphor-icons/react/TextAa";
import { TrayIcon } from "@phosphor-icons/react/Tray";
import { TreeViewIcon } from "@phosphor-icons/react/TreeView";

const ICONS: Record<IconName, Icon> = {
  "arrows-inward": ArrowsInLineHorizontalIcon,
  book: BookIcon,
  brackets: BracketsSquareIcon,
  bug: BugIcon,
  "chart-bars": ChartBarHorizontalIcon,
  code: CodeIcon,
  coins: CoinsIcon,
  flow: FlowArrowIcon,
  gauge: GaugeIcon,
  graph: GraphIcon,
  grid: GridNineIcon,
  hash: HashIcon,
  link: LinkIcon,
  magnifier: MagnifyingGlassIcon,
  map: MapTrifoldIcon,
  queue: QueueIcon,
  ranking: RankingIcon,
  rows: RowsIcon,
  sigma: SigmaIcon,
  sort: SortAscendingIcon,
  stack: StackIcon,
  text: TextAaIcon,
  tray: TrayIcon,
  tree: TreeViewIcon,
  undo: ArrowUUpLeftIcon,
};

/** Their solid drawing is a boxed sign: drawn thick instead. */
const THICK = new Set<Icon>([
  ArrowsInLineHorizontalIcon,
  ArrowUUpLeftIcon,
  BracketsSquareIcon,
  CodeIcon,
  FlowArrowIcon,
  HashIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  SigmaIcon,
  SortAscendingIcon,
  TextAaIcon,
]);

/** An icon named in the challenge file, solid; a plain one without a name. */
export const challengeIcon = (name: IconName | null | undefined): Icon =>
  name ? ICONS[name] : CodeIcon;

/** Draws a solid icon that is chosen by the data. */
export const Glyph = ({ icon, ...props }: IconProps & { icon: Icon }) =>
  createElement(icon, {
    weight: THICK.has(icon) ? "bold" : "fill",
    "aria-hidden": true,
    ...props,
  });

/** The icons' own colours. Green is kept for solved and gold for now. */
export type Hue = "blue" | "orange" | "pink" | "cyan" | "coral";
export const HUE_CLASS: Record<Hue, string> = {
  blue: "text-(--hue-blue)",
  orange: "text-(--hue-orange)",
  pink: "text-(--hue-pink)",
  cyan: "text-(--hue-cyan)",
  coral: "text-(--hue-coral)",
};
const SECTION_HUES: Hue[] = ["blue", "orange", "pink", "cyan", "coral"];
const PATTERN_HUES: Hue[] = ["orange", "cyan", "pink", "coral", "blue"];
export const sectionHue = (index: number) => SECTION_HUES[index % 5]!;
export const patternHue = (index: number) => PATTERN_HUES[index % 5]!;
