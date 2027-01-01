import { WrenchIcon as Wrench } from "@phosphor-icons/react/Wrench";
import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useContext } from "react";
import { Link } from "react-router";

import { useMakeDeveloperTask } from "../../services/support";
import { TaskStatusIcon, taskStatusInfo } from "../../tasks/taskCatalog";
import { SaySupport } from "./ListNotice";

const rowClasses =
  "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-xl bg-(--surface-strong) px-3.5 py-2 text-left text-[0.8125rem]/5 text-(--text)";
const pressClasses =
  "hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)";

/** The task developers have for this ticket, or the button that makes it. */
export function DeveloperTask({
  ticket,
  canManage,
}: {
  ticket: SupportTicketDetail;
  canManage: boolean;
}) {
  const make = useMakeDeveloperTask(ticket.id);
  const say = useContext(SaySupport);
  const task = ticket.staff?.developerTask;
  // The server is older than this page.
  if (task === undefined) return null;
  if (task) {
    const content = (
      <>
        <TaskStatusIcon status={task.status} size={17} />
        <span className="min-w-0 flex-1 truncate font-semibold">
          Developer task
        </span>
        <span className="shrink-0 text-(--muted)">
          {taskStatusInfo(task.status).label}
        </span>
      </>
    );
    return task.path ? (
      <Link to={task.path} className={`${rowClasses} ${pressClasses}`}>
        {content}
      </Link>
    ) : (
      <p className={`m-0 ${rowClasses}`}>{content}</p>
    );
  }
  if (!canManage) return null;
  return (
    <div>
      <button
        type="button"
        disabled={make.isPending}
        onClick={() =>
          make.mutate(undefined, {
            onSuccess: () => say("Developer task made"),
          })
        }
        className={`${rowClasses} ${pressClasses} cursor-pointer font-semibold! disabled:cursor-default disabled:opacity-60`}
      >
        <Wrench size={17} aria-hidden="true" className="text-(--muted)" />
        {make.isPending ? "Making the task…" : "Make developer task"}
      </button>
      {make.error ? (
        <p role="alert" className="m-0 mt-2 text-xs text-rose-500">
          {make.error.message}
        </p>
      ) : null}
    </div>
  );
}
