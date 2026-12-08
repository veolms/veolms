import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { Button } from "../components/Button";
import type { NavigateTo } from "../routing/navigation";
import { WorkshopStateCard } from "./WorkshopStateCard";

export function WorkshopsAccessDenied({
  onNavigatePage,
}: {
  onNavigatePage?: NavigateTo;
}) {
  return (
    <main className="mx-auto grid w-full max-w-[1320px] gap-3.5 sm:gap-6">
      <WorkshopStateCard
        icon={<ShieldWarning size={26} weight="duotone" />}
        title="Access denied"
        message="Workshops are managed by the academy's administrators and instructors."
      >
        <Button onClick={() => onNavigatePage?.("/courses")}>
          Return to courses
        </Button>
      </WorkshopStateCard>
    </main>
  );
}
