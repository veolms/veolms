import { useOnlineStatus } from "../lib/useOnlineStatus";
import { useState } from "react";
import type {
  NotificationChannel,
  NotificationPreference,
} from "@veolms/contracts";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { BellRingingIcon as BellRinging } from "@phosphor-icons/react/BellRinging";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { MegaphoneIcon as Megaphone } from "@phosphor-icons/react/Megaphone";
import { MoonStarsIcon as MoonStars } from "@phosphor-icons/react/MoonStars";
import { ReceiptIcon as Receipt } from "@phosphor-icons/react/Receipt";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import "../styles/features/workspace.css";

import {
  OPTIONAL_NOTIFICATION_GROUPS,
  OPTIONAL_NOTIFICATION_TYPES,
} from "@veolms/contracts/notification-types";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from "../services/notifications";
import { SettingRow, SettingsToggle } from "./SettingsControls";
import { ChatChannelRow } from "./ChatChannelRow";
import { CalendarInvitesRow } from "./CalendarInvitesRow";
import { WhatsAppOffersRow } from "./WhatsAppOffersRow";
import DailyQuietHoursCard from "./DailyQuietHoursCard";
import { useQuietHoursSettings } from "./useQuietHoursSettings";
import { LoadError } from "../components/LoadError";

// The type names come from the list the API sends from, so a toggle here
// always controls notifications that actually exist.
const optionalNotificationTypes = OPTIONAL_NOTIFICATION_TYPES;
const courseUpdateTypes = OPTIONAL_NOTIFICATION_GROUPS.courseUpdates;
const discussionTypes = OPTIONAL_NOTIFICATION_GROUPS.discussions;
const reminderTypes = OPTIONAL_NOTIFICATION_GROUPS.reminders;
const achievementTypes = OPTIONAL_NOTIFICATION_GROUPS.achievements;
const purchaseTypes = OPTIONAL_NOTIFICATION_GROUPS.purchases;
// The academy's own emails (offers, launches): email only.
const marketingTypes = OPTIONAL_NOTIFICATION_GROUPS.marketing;
const channels = ["in_app", "email"] as const;

function preferenceKey(type: string, channel: NotificationChannel): string {
  return `${type}:${channel}`;
}

function buildPreferenceMap(preferences: readonly NotificationPreference[]) {
  return new Map(
    preferences.map((preference) => [
      preferenceKey(preference.notificationType, preference.channel),
      preference.enabled,
    ]),
  );
}

export function NotificationSettings({
  isAuthenticated = true,
}: {
  isAuthenticated?: boolean;
}) {
  const query = useNotificationPreferences({ enabled: isAuthenticated });
  const update = useUpdateNotificationPreferences();
  const isOnline = useOnlineStatus();
  const quietHours = useQuietHoursSettings({ enabled: isAuthenticated });
  const [quietHoursInvalid, setQuietHoursInvalid] = useState(false);
  const preferenceMap = buildPreferenceMap(query.data?.preferences ?? []);
  const isEnabled = (type: string, channel: NotificationChannel) =>
    preferenceMap.get(preferenceKey(type, channel)) ?? true;
  const isChannelEnabled = (channel: NotificationChannel) =>
    optionalNotificationTypes.some((type) => isEnabled(type, channel));
  const isGroupEnabled = (types: readonly string[]) =>
    types.every((type) => channels.some((channel) => isEnabled(type, channel)));
  const isSaving = update.isPending || quietHours.saveStatus === "saving";
  const hasLoadError = query.isError || quietHours.isError;
  const hasSaveError =
    hasLoadError ||
    update.isError ||
    quietHours.saveStatus === "error" ||
    quietHoursInvalid;
  const quietHoursDisabled =
    !isAuthenticated || quietHours.isLoading || quietHours.isError;

  const save = (
    types: readonly string[],
    targetChannels: readonly NotificationChannel[],
    enabled: boolean,
  ) => {
    if (!isAuthenticated) return;
    update.mutate({
      preferences: types.flatMap((notificationType) =>
        targetChannels.map((channel) => ({
          notificationType,
          channel,
          enabled,
        })),
      ),
    });
  };

  return (
    <div className="settings-detail" aria-label="Notification settings">
      <header className="settings-detail__header">
        <div>
          <h2>Notifications</h2>
          <p>Choose the updates that deserve your attention.</p>
        </div>
        <span
          className={`settings-detail__saved ${hasSaveError ? "text-red-400!" : ""}`}
          role={hasSaveError ? "alert" : "status"}
        >
          {hasSaveError ? (
            <WarningCircle
              size={17}
              weight="fill"
              aria-hidden="true"
              data-status-icon="error"
            />
          ) : isSaving && !isOnline ? (
            <Clock size={17} weight="bold" aria-hidden="true" />
          ) : (
            <CheckCircle
              size={17}
              weight="fill"
              aria-hidden="true"
              data-status-icon="success"
            />
          )}
          {!isAuthenticated
            ? "Sign in to manage notifications"
            : hasLoadError
              ? "Could not load notification settings"
              : quietHoursInvalid
                ? "Check the quiet-hours times"
                : update.isError || quietHours.saveStatus === "error"
                  ? "Save failed"
                  : isSaving
                    ? isOnline
                      ? "Saving…"
                      : "Waiting for internet"
                    : "Saved automatically"}
        </span>
      </header>
      {query.isError && !query.data ? (
        <LoadError
          compact
          subject="your notification settings"
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : null}

      <section className="settings-section" aria-labelledby="delivery-heading">
        <header className="settings-section__heading">
          <BellRinging size={20} weight="duotone" />
          <div>
            <h3 id="delivery-heading">Delivery</h3>
            <p>Choose where optional updates should reach you.</p>
          </div>
        </header>
        <div className="settings-row-list">
          <SettingRow
            icon={Bell}
            label="In-app notifications"
            note="Show activity and reminders in the notification center."
          >
            <SettingsToggle
              checked={isChannelEnabled("in_app")}
              onChange={(enabled) =>
                save(optionalNotificationTypes, ["in_app"], enabled)
              }
              label="In-app notifications"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={BellRinging}
            label="Email notifications"
            note="Receive optional updates at your verified email address."
          >
            <SettingsToggle
              checked={isChannelEnabled("email")}
              onChange={(enabled) =>
                save(optionalNotificationTypes, ["email"], enabled)
              }
              label="Email notifications"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          {isAuthenticated ? <ChatChannelRow /> : null}
          {isAuthenticated ? <CalendarInvitesRow /> : null}
          {isAuthenticated ? <WhatsAppOffersRow /> : null}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="activity-heading">
        <header className="settings-section__heading">
          <ChatCircleDots size={20} weight="duotone" />
          <div>
            <h3 id="activity-heading">Course activity</h3>
            <p>
              Fine-tune updates from the courses and communities you follow.
            </p>
          </div>
        </header>
        <div className="settings-row-list">
          <SettingRow
            icon={BookOpen}
            label="Course updates"
            note="Published courses and media processing updates."
          >
            <SettingsToggle
              checked={isGroupEnabled(courseUpdateTypes)}
              onChange={(enabled) => save(courseUpdateTypes, channels, enabled)}
              label="Course updates"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={ChatCircleDots}
            label="Discussion replies"
            note="Replies, mentions, accepted answers, and outcomes of your reports."
          >
            <SettingsToggle
              checked={isGroupEnabled(discussionTypes)}
              onChange={(enabled) => save(discussionTypes, channels, enabled)}
              label="Discussion replies"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={BellRinging}
            label="Learning reminders"
            note="Prompts to make time for your next lesson, and newly assigned quizzes."
          >
            <SettingsToggle
              checked={isGroupEnabled(reminderTypes)}
              onChange={(enabled) => save(reminderTypes, channels, enabled)}
              label="Learning reminders"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={Trophy}
            label="Milestones & achievements"
            note="Quiz results, daily goals, streaks, and certificates."
          >
            <SettingsToggle
              checked={isGroupEnabled(achievementTypes)}
              onChange={(enabled) => save(achievementTypes, channels, enabled)}
              label="Milestones and achievements"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={Receipt}
            label="Purchases & refunds"
            note="Payment confirmations, failed payments, and refunds. Invoices stay in your order history."
          >
            <SettingsToggle
              checked={isGroupEnabled(purchaseTypes)}
              onChange={(enabled) => save(purchaseTypes, channels, enabled)}
              label="Purchases and refunds"
              disabled={!isAuthenticated || !query.data || update.isPending}
            />
          </SettingRow>
          <SettingRow
            icon={Megaphone}
            label="Offers and announcements"
            note="Emails from the academy about new courses, workshops and offers. Receipts and sign-in codes always arrive."
          >
            <SettingsToggle
              checked={marketingTypes.every((type) => isEnabled(type, "email"))}
              onChange={(enabled) => save(marketingTypes, ["email"], enabled)}
              label="Offers and announcements"
              disabled={!isAuthenticated || query.isPending || update.isPending}
            />
          </SettingRow>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="quiet-heading">
        <header className="settings-section__heading">
          <MoonStars size={20} weight="duotone" />
          <div>
            <h3 id="quiet-heading">Daily quiet hours</h3>
            <p>Set it once. Quiet hours repeat automatically every day.</p>
          </div>
          {quietHours.isLoading ? (
            <span
              className="ml-auto inline-block h-7 w-12 shrink-0 motion-safe:animate-pulse rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
              aria-hidden="true"
            />
          ) : (
            <SettingsToggle
              className="ml-auto align-middle"
              checked={quietHours.schedule.enabled}
              onChange={(enabled) =>
                quietHours.setSchedule({ ...quietHours.schedule, enabled })
              }
              label="Daily quiet hours"
              disabled={quietHoursDisabled}
            />
          )}
        </header>
        <DailyQuietHoursCard
          schedule={quietHours.schedule}
          override={quietHours.override}
          timeZone={quietHours.timeZone}
          active={quietHours.active}
          windowEndsAt={quietHours.windowEndsAt}
          hasSavedSchedule={quietHours.hasSavedSchedule}
          saveStatus={quietHours.saveStatus}
          saveError={quietHours.saveError}
          loading={quietHours.isLoading}
          loadError={quietHours.isError}
          disabled={quietHoursDisabled}
          onScheduleChange={quietHours.setSchedule}
          onSetOverride={quietHours.setOverride}
          onRemoveOverride={quietHours.removeOverride}
          onOverrideExpired={quietHours.overrideExpired}
          onRetrySave={() => {
            void quietHours.retrySave().catch(() => undefined);
          }}
          onRefreshState={quietHours.refresh}
          onValidationChange={setQuietHoursInvalid}
        />
      </section>
    </div>
  );
}
