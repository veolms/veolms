import type {
  HomePageFestive,
  HomePageFestiveTheme,
} from "@veolms/contracts/home-page-defaults";
import { lazy, type ComponentType } from "react";

export interface FestiveRowProps {
  /** The year an admin set for New Year; without one, the coming year. */
  year?: number | null;
}

/** What a festival's scene file draws over the coupon. */
interface FestiveScene {
  /**
   * The sky, in the sidebar only: from the top of the room there is, which
   * a small window leaves little of, down behind the row to its foot. Its
   * parts are placed and sized by that room (`%`, `cqh`).
   */
  Sky: ComponentType;
  /** The row of small figures the coupon hangs under, `h-12` tall. */
  Row: ComponentType<FestiveRowProps>;
}

interface FestiveTheme extends FestiveScene {
  /** Names the festival, as in "Hide the Diwali offer". */
  name: string;
  /** Offered as the greeting when an admin chooses the festival. */
  greeting: string;
  /** The coupon's colours, as the `--ticket-*` variables it reads. */
  ticket: string;
  /** The festival's light, over the foot of the sidebar. */
  sidebarGlow: string;
  /** The same light behind the offer in the phone's menu. */
  menuGlow: string;
}

const Nothing = () => null;

/**
 * A scene's drawings, fetched when they are first shown: the sidebar is on
 * every page, and most of the year it shows none of them. They are only
 * decoration, so one that cannot be fetched is left out.
 */
function lazyScene(load: () => Promise<FestiveScene>): FestiveScene {
  const part = (name: keyof FestiveScene) =>
    lazy(() =>
      load().then(
        (scene) => ({ default: scene[name] }),
        () => ({ default: Nothing }),
      ),
    );
  return { Sky: part("Sky"), Row: part("Row") };
}

const festiveThemes: Record<HomePageFestiveTheme, FestiveTheme> = {
  diwali: {
    ...lazyScene(() => import("./DiwaliScene")),
    name: "Diwali",
    greeting: "Happy Diwali",
    ticket:
      "[--ticket-line:rgb(233_184_114/0.55)] [--ticket-line-hover:rgb(233_184_114/0.85)] [--ticket-fill:rgb(233_184_114/0.06)] [--ticket-fill-hover:rgb(233_184_114/0.14)] [--ticket-label:#C9A877] [--ticket-code:#FFE2A8] [--ticket-action:#E9B872] [--ticket-note:#F2C27A] [:root[data-theme=light]_&]:[--ticket-line:rgb(180_97_14/0.45)] [:root[data-theme=light]_&]:[--ticket-line-hover:rgb(180_97_14/0.7)] [:root[data-theme=light]_&]:[--ticket-fill:rgb(180_97_14/0.06)] [:root[data-theme=light]_&]:[--ticket-fill-hover:rgb(180_97_14/0.12)] [:root[data-theme=light]_&]:[--ticket-label:#8A5A1E] [:root[data-theme=light]_&]:[--ticket-code:#7C3A0A] [:root[data-theme=light]_&]:[--ticket-action:#A3520B] [:root[data-theme=light]_&]:[--ticket-note:#A3520B]",
    sidebarGlow:
      "bg-[radial-gradient(ellipse_50%_50%_at_50%_58%,rgb(255_150_50/0.2)_0%,rgb(255_150_50/0.1)_32%,rgb(255_150_50/0.03)_62%,transparent)]",
    menuGlow:
      "bg-[radial-gradient(closest-side,rgb(255_150_50/0.16),rgb(255_150_50/0.06)_50%,transparent)]",
  },
  christmas: {
    ...lazyScene(() => import("./ChristmasScene")),
    name: "Christmas",
    greeting: "Merry Christmas",
    ticket:
      "[--ticket-line:rgb(240_122_110/0.6)] [--ticket-line-hover:rgb(240_122_110/0.9)] [--ticket-fill:rgb(240_122_110/0.07)] [--ticket-fill-hover:rgb(240_122_110/0.15)] [--ticket-label:#8FCFA6] [--ticket-code:#FFEDE6] [--ticket-action:#FF9E90] [--ticket-note:#FFB9AC] [:root[data-theme=light]_&]:[--ticket-line:rgb(178_44_44/0.45)] [:root[data-theme=light]_&]:[--ticket-line-hover:rgb(178_44_44/0.7)] [:root[data-theme=light]_&]:[--ticket-fill:rgb(178_44_44/0.05)] [:root[data-theme=light]_&]:[--ticket-fill-hover:rgb(178_44_44/0.11)] [:root[data-theme=light]_&]:[--ticket-label:#25603F] [:root[data-theme=light]_&]:[--ticket-code:#8E1B1B] [:root[data-theme=light]_&]:[--ticket-action:#A32626] [:root[data-theme=light]_&]:[--ticket-note:#A32626]",
    sidebarGlow:
      "bg-[radial-gradient(ellipse_50%_50%_at_50%_58%,rgb(140_185_255/0.17)_0%,rgb(140_185_255/0.08)_32%,rgb(140_185_255/0.025)_62%,transparent)]",
    menuGlow:
      "bg-[radial-gradient(closest-side,rgb(140_185_255/0.15),rgb(140_185_255/0.05)_50%,transparent)]",
  },
  "new-year": {
    ...lazyScene(() => import("./NewYearScene")),
    name: "New Year",
    greeting: "Happy New Year",
    ticket:
      "[--ticket-line:rgb(183_168_255/0.55)] [--ticket-line-hover:rgb(183_168_255/0.85)] [--ticket-fill:rgb(183_168_255/0.07)] [--ticket-fill-hover:rgb(183_168_255/0.15)] [--ticket-label:#ABA3DC] [--ticket-code:#F4F0FF] [--ticket-action:#C9BEFF] [--ticket-note:#F2D08E] [:root[data-theme=light]_&]:[--ticket-line:rgb(88_70_180/0.42)] [:root[data-theme=light]_&]:[--ticket-line-hover:rgb(88_70_180/0.7)] [:root[data-theme=light]_&]:[--ticket-fill:rgb(88_70_180/0.05)] [:root[data-theme=light]_&]:[--ticket-fill-hover:rgb(88_70_180/0.11)] [:root[data-theme=light]_&]:[--ticket-label:#544B96] [:root[data-theme=light]_&]:[--ticket-code:#3A2C8C] [:root[data-theme=light]_&]:[--ticket-action:#5140AE] [:root[data-theme=light]_&]:[--ticket-note:#8A4F0C]",
    sidebarGlow:
      "bg-[radial-gradient(ellipse_50%_50%_at_50%_58%,rgb(150_128_255/0.2)_0%,rgb(150_128_255/0.09)_32%,rgb(150_128_255/0.03)_62%,transparent)]",
    menuGlow:
      "bg-[radial-gradient(closest-side,rgb(150_128_255/0.17),rgb(150_128_255/0.06)_50%,transparent)]",
  },
};

/**
 * The festival an offer is dressed for. A copy of the settings from before
 * there was a choice (a page kept by the tab, an older API) names none: it
 * is Diwali's.
 */
export function getFestiveTheme({
  theme,
}: Pick<HomePageFestive, "theme">): FestiveTheme {
  return festiveThemes[theme] ?? festiveThemes.diwali;
}
