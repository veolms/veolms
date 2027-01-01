import { CloudCheckIcon as CloudCheck } from "@phosphor-icons/react/CloudCheck";
import { CloudSlashIcon as CloudSlash } from "@phosphor-icons/react/CloudSlash";

export default function OfflineLineIcon({ isBack }: { isBack: boolean }) {
  const Icon = isBack ? CloudCheck : CloudSlash;
  return (
    <Icon
      size={16}
      weight="bold"
      className="shrink-0 text-(--muted)"
      aria-hidden="true"
    />
  );
}
