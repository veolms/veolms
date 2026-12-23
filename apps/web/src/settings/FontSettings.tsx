import { TextAaIcon as TextAa } from "@phosphor-icons/react/TextAa";
import { useEffect, useRef, useState } from "react";
import { ThemedSelect } from "../ThemedSelect";
import {
  applyAppFont,
  getAppFontChoices,
  loadAppFont,
  readAppFont,
  type AppFontId,
} from "./appFont";
import { APP_FONT_FILES } from "./appFontFiles";
import { SETTINGS_SELECT_TRIGGER, SettingRow } from "./SettingsControls";

const OPTIONS = getAppFontChoices(APP_FONT_FILES).map(
  ({ id, name, note, family }) =>
    [
      id,
      name,
      {
        description: note,
        flag: <span style={{ fontFamily: family }}>Aa</span>,
      },
    ] as const,
);

export function FontSettings() {
  const [font, setFont] = useState<AppFontId>("default");
  const [failed, setFailed] = useState(false);
  const latestChoice = useRef<AppFontId>("default");
  const rowRef = useRef<HTMLDivElement>(null);

  // Read after mount, so the first render matches the prerendered page.
  useEffect(() => setFont(readAppFont(APP_FONT_FILES)), []);

  const choose = async (next: AppFontId) => {
    latestChoice.current = next;
    setFailed(false);
    try {
      await loadAppFont(next);
    } catch {
      if (latestChoice.current === next) setFailed(true);
      return;
    }
    if (latestChoice.current !== next) return;
    applyAppFont(next);
    setFont(next);
    // The new font moves the page under the reader.
    requestAnimationFrame(() =>
      rowRef.current?.scrollIntoView({ block: "nearest" }),
    );
  };

  return (
    <section className="settings-section">
      <h2>Font</h2>
      <div className="settings-row-list" ref={rowRef}>
        <SettingRow
          className="settings-row--text-size"
          icon={TextAa}
          label="App font"
          note="Used across the app on this device. Code keeps its own font."
        >
          <ThemedSelect
            value={font}
            onValueChange={(next) => void choose(next)}
            options={OPTIONS}
            ariaLabel="App font"
            triggerClassName={SETTINGS_SELECT_TRIGGER}
          />
        </SettingRow>
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-[0.8rem] text-(--danger)">
          This font could not be loaded. Check your connection, reload the page
          and try again.
        </p>
      )}
      <div className="mt-3 rounded-xl border border-(--border) bg-(--surface) p-4 text-(--text)">
        <p className="m-0 text-[1.05rem] font-bold">Learn JavaScript today</p>
        <p className="mt-1 mb-0 text-[0.85rem] text-(--text-secondary)">
          Short lessons, real practice, and your progress saved as you go.
        </p>
        <p className="mt-2 mb-0 text-[0.8rem] text-(--muted)">
          Il1 O0 · ₹1,499 · 12:45
        </p>
        <p lang="hi" className="mt-1 mb-0 text-[0.85rem] text-(--muted)">
          कोर्स शुरू करें
        </p>
      </div>
    </section>
  );
}
