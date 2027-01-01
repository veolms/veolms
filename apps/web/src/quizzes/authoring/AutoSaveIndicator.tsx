import { AutosaveStatus } from "../../lib/autosync";

export function AutoSaveIndicator({
  status,
  saveMode = "self",
}: {
  status: "saving" | "saved" | "failed" | null;
  saveMode?: "page" | "self";
}) {
  if (saveMode === "page" || !status) return null;
  const syncStatus =
    status === "saving" ? "syncing" : status === "saved" ? "saved" : "error";
  return <AutosaveStatus status={syncStatus} />;
}
