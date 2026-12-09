import { AutosaveStatus } from "../../lib/autosync";

export function AutoSaveIndicator({
  status,
}: {
  status: "saving" | "saved" | "failed" | null;
}) {
  if (!status) return null;
  const syncStatus =
    status === "saving" ? "syncing" : status === "saved" ? "saved" : "error";
  return <AutosaveStatus status={syncStatus} />;
}
