import { academyName, useBrand } from "../store/academyBrand";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { GithubLogoIcon as GithubLogo } from "@phosphor-icons/react/GithubLogo";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { LinkedinLogoIcon as LinkedinLogo } from "@phosphor-icons/react/LinkedinLogo";
import { PhoneIcon as Phone } from "@phosphor-icons/react/Phone";
import { SealCheckIcon as SealCheck } from "@phosphor-icons/react/SealCheck";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { lazy, Suspense, useContext, useEffect, useState } from "react";
import type { PublicProfileResponse } from "@veolms/contracts";
import { useProfileDirectMessage } from "../chat/useStartDirectChat";
import { PageHeading } from "../components/PageHeading";
import { safeExternalUrl } from "../lib/external-url";
import { PublicProfileCard } from "../components/PublicProfileCard";
import { ResponsiveAvatar } from "../components/ResponsiveAvatar";
import { ProfileNavigationContext } from "./ProfileLink";
import {
  NOT_FOUND_SECTION,
  notFoundDocumentTitle,
  routeDescriptors,
} from "../routing/routeDescriptors";
import { useDocumentTitle } from "../routing/useDocumentTitle";
import { usePublicProfile } from "../services/auth";
import { usePublicLearningGraph } from "../services/learning-goals";
import { resolvePublicProfileView } from "./publicProfileView";
import "../styles/features/profile.css";
import PublicProgressCard from "./PublicProgressCard";
import { PublicStreakBadge } from "./progress/PublicStreakBadge";

// The app's own not-found screen, the one an address no page answers to
// shows. Loaded only when a lookup finds no profile.
const NotFoundPage = lazy(() =>
  import("../courses/PlaceholderPage").then((module) => ({
    default: module.PlaceholderPage,
  })),
);

interface PublicProfilePageProps {
  username?: string;
  onNavigateBack?: () => void;
}

export function PublicProfileAvatar({
  profile,
}: {
  profile: PublicProfileResponse;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [profile.avatarDataUrl]);

  // On someone's own profile page the portrait is content, not decoration,
  // so it is named. The placeholder icon shown without one stays hidden.
  const hasPortrait = Boolean(profile.avatarDataUrl) && !imageFailed;

  return (
    <span
      className="settings-profile__avatar settings-profile__avatar--large"
      aria-hidden={hasPortrait ? undefined : true}
    >
      {profile.avatarDataUrl && !imageFailed ? (
        <ResponsiveAvatar
          src={profile.avatarDataUrl}
          srcSet={profile.avatarSrcSet}
          sizes="150px"
          alt={`${profile.displayName || profile.username}'s profile picture`}
          width={160}
          height={160}
          loading="eager"
          fetchPriority="high"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <User
          className="settings-profile__avatar-fallback"
          size={72}
          weight="duotone"
        />
      )}
    </span>
  );
}

export function PublicProfileLinks({
  profile,
}: {
  profile: PublicProfileResponse;
}) {
  const linkedinUrl = safeExternalUrl(profile.linkedinUrl);
  const githubUrl = safeExternalUrl(profile.githubUrl);
  const websiteUrl = safeExternalUrl(profile.websiteUrl);

  return (
    <div className="settings-profile__public-links">
      {linkedinUrl ? (
        <a href={linkedinUrl} target="_blank" rel="noreferrer">
          <LinkedinLogo size={16} weight="fill" /> LinkedIn
        </a>
      ) : null}
      {githubUrl ? (
        <a href={githubUrl} target="_blank" rel="noreferrer">
          <GithubLogo size={16} weight="fill" /> GitHub
        </a>
      ) : null}
      {profile.email ? (
        <a href={`mailto:${profile.email}`}>
          <EnvelopeSimple size={16} /> {profile.email}
        </a>
      ) : null}
      {profile.phoneNo ? (
        <a href={`tel:${profile.phoneNo.replace(/\s/g, "")}`}>
          <Phone size={16} /> {profile.phoneNo}
        </a>
      ) : null}
      {websiteUrl ? (
        <a href={websiteUrl} target="_blank" rel="noreferrer">
          <Globe size={16} /> Portfolio
        </a>
      ) : null}
    </div>
  );
}

export function PublicProfilePage({
  username,
  onNavigateBack,
}: PublicProfilePageProps) {
  useBrand();
  const navigateTo = useContext(ProfileNavigationContext);
  const {
    data: profile,
    error,
    isError,
    isLoading,
    refetch,
  } = usePublicProfile(username);
  const directMessage = useProfileDirectMessage({
    profileId: profile?.id,
    onNavigatePage: navigateTo,
  });
  const learningGraph = usePublicLearningGraph(profile?.username, {
    enabled: Boolean(profile),
  });
  const view = resolvePublicProfileView({
    isLoading,
    isError,
    errorStatus: error?.status,
    hasProfile: Boolean(profile),
  });
  // Any one-word address can be a username, so the route is titled as a
  // profile until the profile turns out not to exist. Both titles are set
  // here, so going on to a member who does exist titles the tab again.
  useDocumentTitle(
    view === "not-found"
      ? notFoundDocumentTitle()
      : `${routeDescriptors["public-profile"].title} · ${academyName()}`,
  );

  if (view === "not-found") {
    return (
      <Suspense fallback={null}>
        {/* The not-found screen is the same for every role. */}
        <NotFoundPage section={NOT_FOUND_SECTION} role="student" />
      </Suspense>
    );
  }

  return (
    <main
      className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5"
      aria-labelledby="public-profile-title"
    >
      <PageHeading
        id="public-profile-title"
        title="Public profile"
        description="Profile details this member has chosen to share."
        onNavigateBack={onNavigateBack}
      />

      {view === "loading" ? (
        <section
          className="settings-profile__public-card"
          aria-label="Loading public profile"
          role="status"
        >
          <div className="settings-profile__public-art" aria-hidden="true" />
          <div className="settings-profile__public-content animate-pulse">
            <span className="size-32 rounded-full bg-(--surface-strong)" />
            <span className="h-6 w-48 max-w-full rounded-md bg-(--surface-strong)" />
            <span className="h-4 w-32 max-w-full rounded-md bg-(--surface-strong)" />
            <span className="h-4 w-full max-w-xl rounded-md bg-(--surface-strong)" />
            <span className="sr-only">Loading public profile</span>
          </div>
        </section>
      ) : view === "unavailable" || !profile ? (
        <section
          className="settings-profile__public-card"
          aria-label="Public profile details"
        >
          <div className="settings-profile__public-art" aria-hidden="true" />
          <div className="settings-profile__public-content">
            <h2 className="text-lg font-semibold text-(--text)">
              This profile is unavailable
            </h2>
            <p className="max-w-prose text-sm leading-6 text-(--muted)">
              Check the profile address or try loading it again.
            </p>
            <button
              type="button"
              className="rounded-lg border border-(--border) bg-(--surface-strong) px-3 py-2 text-sm font-medium text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
              onClick={() => void refetch()}
            >
              Try again
            </button>
          </div>
        </section>
      ) : (
        <>
          <PublicProfileCard
            displayName={profile.displayName}
            username={profile.username}
            avatar={<PublicProfileAvatar profile={profile} />}
            bio={profile.bio}
            badge={profile.teamTitle}
            streakBadge={
              learningGraph.data && learningGraph.data.currentStreakDays ? (
                <PublicStreakBadge
                  currentStreak={learningGraph.data.currentStreakDays}
                />
              ) : undefined
            }
            links={<PublicProfileLinks profile={profile} />}
            verifiedIcon={
              <SealCheck
                size={21}
                weight="fill"
                aria-label="Verified profile"
              />
            }
            footer={
              directMessage.canMessage || directMessage.hint ? (
                <div className="relative z-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                  {directMessage.hint && (
                    <p
                      role="status"
                      className="m-0 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-2 text-center text-xs font-medium text-(--muted)"
                    >
                      {directMessage.hint}
                    </p>
                  )}
                  {directMessage.canMessage && (
                    <button
                      type="button"
                      disabled={directMessage.isPending}
                      onClick={() => directMessage.startChat()}
                      title={directMessage.blockedMessage ?? undefined}
                      className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 border-0 bg-transparent text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60 ${
                        directMessage.blockedMessage
                          ? "text-(--muted) hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                          : "text-(--accent-ink,var(--accent)) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                      }`}
                    >
                      {directMessage.isPending ? (
                        <CircleNotch
                          size={16}
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChatCircleText
                          size={17}
                          weight="bold"
                          aria-hidden="true"
                        />
                      )}
                      Message
                    </button>
                  )}
                </div>
              ) : undefined
            }
          />
          {learningGraph.data ? (
            <PublicProgressCard graph={learningGraph.data} />
          ) : null}
        </>
      )}
    </main>
  );
}
