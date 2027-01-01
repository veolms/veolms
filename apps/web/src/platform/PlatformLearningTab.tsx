import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { TargetIcon as Target } from "@phosphor-icons/react/Target";
import { useId, useState } from "react";

import { Button } from "../components/Button";
import { inputClass } from "../components/formStyles";
import { SettingRow } from "../settings/SettingsControls";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";
import { usePlatformSettingsEditor } from "./usePlatformSettingsEditor";

// A form's control drops under its text on a phone, as in Platform > AI.
const ROW_CLASS =
  "max-[480px]:[grid-template-columns:2rem_minmax(0,1fr)] max-[480px]:[&_.settings-row__control]:col-start-2 max-[480px]:[&_.settings-row__control]:justify-start";

/**
 * Platform > Learning: the share of a learner's daily goal that counts as a
 * streak day. A change starts on the learner's next day, so a day already in
 * progress keeps the value it was judged by.
 */
export function PlatformLearningTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const { query, settings, save, saving } =
    usePlatformSettingsEditor(setNotice);
  // What the admin typed, or null to show the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();

  if (!settings) {
    return (
      <PlatformSettingsStatus
        isError={query.isError}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const saved = settings.learning.streakThresholdPercent;
  const value = draft ?? String(saved);
  const percent = Number(value);
  const valid =
    value.trim() !== "" &&
    Number.isInteger(percent) &&
    percent >= 1 &&
    percent <= 100;
  const changed = draft !== null && percent !== saved;

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Learning</h2>
          <p>
            How a student&rsquo;s days of learning build a streak, and what
            keeps yesterday&rsquo;s run alive today.
          </p>
        </div>
      </header>

      <section
        className="settings-section"
        aria-labelledby="platform-streaks-heading"
      >
        <header className="settings-section__heading mb-3">
          <Fire size={20} weight="duotone" />
          <div>
            <h3 id="platform-streaks-heading">Streaks</h3>
            <p>
              A day counts towards a learner&rsquo;s streak once the time
              credited reaches this share of the daily goal that was in force
              when the day began. The change starts on the learner&rsquo;s next
              day; today and past days keep the share they were judged by.
            </p>
          </div>
        </header>
        <div className="settings-row-list">
          <SettingRow
            className={ROW_CLASS}
            icon={Target}
            label="Streak threshold"
            note="The share of the daily goal a learner must reach for the day to keep their streak going. A lower share makes the streak easier to keep."
          >
            <form
              data-settings-row-form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!valid || !changed) return;
                save(
                  { learning: { streakThresholdPercent: percent } },
                  `A streak day now needs ${percent}% of the daily goal.`,
                  // Keep what the admin typed if the save fails, so the
                  // optimistic value never replaces the input with the old one.
                  () => setDraft(null),
                );
              }}
            >
              <input
                id={inputId}
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={1}
                value={value}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Streak threshold percent"
                aria-invalid={!valid}
                aria-describedby={noteId}
                className={`${inputClass} w-20 text-center`}
              />
              <span className="text-sm font-semibold text-(--text)">%</span>
              <Button
                type="submit"
                variant="quiet"
                elevation="flat"
                disabled={!valid || !changed || saving}
              >
                {saving ? "Saving…" : "Save"}
              </Button>
            </form>
          </SettingRow>
        </div>
        <p
          id={noteId}
          className={`m-0 mt-3 text-sm ${valid ? "text-(--muted)" : "text-rose-500"}`}
        >
          {!valid
            ? "Enter a whole number from 1 to 100."
            : `At ${draft === null ? saved : percent}%, a learner with a 60 min goal needs ${Math.ceil(((draft === null ? saved : percent) * 60) / 100)} min to keep the streak.`}
        </p>
      </section>
    </div>
  );
}
