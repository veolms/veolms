import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { HeroVideoPlayback } from "@veolms/contracts";
import type { VideoPlayerHandle } from "@veolms/video-player";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type Ref,
} from "react";
import { showOriginalThumbnail } from "../../courses/courseMedia";
import { isSlowOrMeteredConnection } from "../../lib/scheduleWarmUp";
import { notePlayerSwitchesOff } from "../../learning/player/playerSwitches";
import { homeService } from "../../services/home";
import { heroLaptopDrawnSizeClasses } from "./HeroLaptopScreen";
import {
  heroVideoSync,
  isHeroVideoStarted,
  markHeroVideoStarted,
  subscribeToHeroVideoStarted,
} from "./heroVideoSync";
import { endFirstFreeLessonPreparation } from "./useFirstFreeLessonPrepared";

const loadHeroVideoPlayer = () => import("./HeroVideoPlayer");
const HeroVideoPlayer = lazy(loadHeroVideoPlayer);

let prepared: Promise<HeroVideoPlayback> | null = null;

/**
 * What playing the video needs: its playback details (the stream and its
 * token) and the player's code. Fetched once for the page, whichever asks
 * first: a pointer on the play button or a press. A failure is asked again
 * next time.
 */
function prepareHeroVideo(): Promise<HeroVideoPlayback> {
  if (!prepared) {
    const promise = Promise.all([
      homeService.getHeroVideoPlayback(),
      loadHeroVideoPlayer(),
    ]).then(([playback]) => {
      notePlayerSwitchesOff(playback.playerSwitchesOff);
      return playback;
    });
    prepared = promise;
    promise.catch(() => {
      if (prepared === promise) prepared = null;
    });
  }
  return prepared;
}

/** A press is likely: what it needs, but none of the video. */
function prepareForPress(): void {
  if (isSlowOrMeteredConnection()) return;
  void prepareHeroVideo().catch(() => undefined);
}

/** Where the hero's video is shown. */
export type HeroVideoFrame = "laptop" | "card";

/**
 * The hero's video (the one chosen in the home page settings), played by
 * the lesson page's own player in its phone layout: on the laptop in the
 * hero picture, and in the card a narrow page shows in place of the picture.
 *
 * Until the visitor presses play this is the poster and a play button drawn
 * like the player's, and none of the video is fetched: most visitors never
 * play it. A pointer or focus on the button fetches the playback details and
 * the player's code; the press puts the player up, which plays once loaded.
 */
export function HeroVideo({
  poster,
  frame,
}: {
  /** Shown until the video is played. */
  poster?: string;
  frame: HeroVideoFrame;
}) {
  const [playback, setPlayback] = useState<HeroVideoPlayback | null>(null);
  const [ownPress, setPressed] = useState(false);
  // Started in the hero's other frame (before the window was resized across
  // the switch) counts as started here: this one carries on from it.
  const startedElsewhere = useSyncExternalStore(
    subscribeToHeroVideoStarted,
    isHeroVideoStarted,
    () => false,
  );
  const pressed = ownPress || startedElsewhere;
  const [loading, setLoading] = useState(false);
  const [player, setPlayer] = useState<VideoPlayerHandle | null>(null);
  const [posterElement, setPosterElement] = useState<HTMLDivElement | null>(
    null,
  );
  // The hero holds the video twice and shows one of them: this one is put up
  // when it comes on screen after the other was started.
  useEffect(() => {
    if (!posterElement || !startedElsewhere || ownPress) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      prepareHeroVideo().then(setPlayback, () => undefined);
    });
    observer.observe(posterElement);
    return () => observer.disconnect();
  }, [ownPress, posterElement, startedElsewhere]);

  const start = () => {
    endFirstFreeLessonPreparation();
    setPressed(true);
    if (loading) return;
    setLoading(true);
    // A press that fails (the API not answering) leaves the button as it
    // was, to be pressed again.
    prepareHeroVideo().then(
      (details) => {
        markHeroVideoStarted();
        setPlayback(details);
      },
      () => {
        setLoading(false);
        setPressed(false);
      },
    );
  };

  // The poster stays until the press has a player to play.
  const posterShown = !pressed || !player;
  const video = (
    <div className={`relative ${frame === "laptop" ? "size-full" : ""}`}>
      {playback ? (
        <div
          className={
            posterShown
              ? `absolute inset-0 ${frame === "card" ? "overflow-hidden rounded-xl" : ""}`
              : frame === "laptop"
                ? "size-full"
                : undefined
          }
          aria-hidden={posterShown || undefined}
          inert={posterShown}
        >
          <Suspense fallback={null}>
            <HeroVideoPlayer
              playback={playback}
              poster={poster}
              frame={frame}
              autoPlay={ownPress || (pressed && heroVideoSync.playing)}
              onPlayer={setPlayer}
            />
          </Suspense>
        </div>
      ) : null}
      {posterShown ? (
        <div className={playback ? "relative z-10 size-full" : "size-full"}>
          <HeroVideoPoster
            ref={setPosterElement}
            poster={poster}
            frame={frame}
            loading={pressed}
            onPlay={start}
          />
        </div>
      ) : null}
    </div>
  );
  // The laptop's screen is drawn far smaller than it is laid out; the video
  // is laid out at the size it is seen at, so its controls are a phone's.
  return frame === "laptop" ? (
    <div className={heroLaptopDrawnSizeClasses}>{video}</div>
  ) : (
    video
  );
}

/** The poster with the player's play button (LessonCentralControls). */
function HeroVideoPoster({
  ref,
  poster,
  frame,
  loading,
  onPlay,
}: {
  ref?: Ref<HTMLDivElement>;
  poster?: string;
  frame: HeroVideoFrame;
  loading: boolean;
  onPlay: () => void;
}) {
  return (
    <div
      ref={ref}
      className={`relative overflow-hidden bg-black ${
        frame === "laptop" ? "size-full" : "aspect-video w-full rounded-xl"
      }`}
    >
      {poster ? (
        <img
          src={poster}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onError={(event) => showOriginalThumbnail(event.currentTarget)}
        />
      ) : null}
      {/* Pressed, it steps aside: the player's own loader shows while the
          video gets ready. */}
      <button
        type="button"
        aria-label={loading ? "Loading video" : "Play video"}
        aria-busy={loading || undefined}
        onPointerEnter={prepareForPress}
        onPointerDown={prepareForPress}
        onFocus={prepareForPress}
        onClick={onPlay}
        className={`absolute top-1/2 left-1/2 grid size-15.5 -translate-1/2 cursor-pointer place-items-center rounded-full bg-[rgb(5_7_11/0.5)] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${loading ? "opacity-0" : ""}`}
      >
        <Play weight="fill" size={29} />
      </button>
    </div>
  );
}
