import { CpuIcon as Cpu } from "@phosphor-icons/react/Cpu";
import {
  MEDIA_WORKER_OFFLINE_AFTER_SECONDS,
  type MediaWorker,
  type MediaWorkerListResponse,
} from "@veolms/contracts";
import { ElevatedCard } from "../../components/ElevatedCard";
import { TimeAgo } from "../../components/TimeAgo";
import { useMediaWorkers } from "../../services/media-processing";
import {
  chipClassName,
  EmptyState,
  ListSkeleton,
  LoadError,
  rowDividerClassName,
  StatusChip,
  tableHeaderClassName,
} from "../../team/TeamBits";
import { hwaccelLabel } from "./transcodingOptions";
import {
  InlineCode,
  MEDIA_WORKER_START_COMMAND,
  ProcessingMethodNotice,
  VideoNotice,
} from "./videoProcessingControls";

const QUEUE_FIGURES: readonly (readonly [
  keyof MediaWorkerListResponse["queue"],
  string,
])[] = [
  ["queued", "Waiting"],
  ["running", "Encoding now"],
  ["failedLastDay", "Failed in the last day"],
];

const hardware = (worker: MediaWorker) => {
  const accelerated = worker.hwaccel.filter((value) => value !== "none");
  return accelerated.length
    ? accelerated.map(hwaccelLabel).join(", ")
    : "CPU only";
};

/**
 * Platform → Media workers: each worker's last heartbeat, what it can do
 * and how busy it is, the job queue, and a warning when jobs wait with no
 * worker online. Refreshed every few seconds while open.
 */
export function PlatformMediaWorkersTab() {
  const query = useMediaWorkers({ live: true });
  const data = query.data;
  const onlineCount =
    data?.workers.filter((worker) => worker.online).length ?? 0;

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Media workers</h2>
          <p>
            The servers that encode videos and audio lessons. A worker shows as
            offline when it has not been heard from for{" "}
            {MEDIA_WORKER_OFFLINE_AFTER_SECONDS} seconds.
          </p>
        </div>
      </header>
      <ProcessingMethodNotice dispatchStrategy={data?.dispatchStrategy} />

      {!data ? (
        query.isError ? (
          <LoadError
            icon={Cpu}
            title="The media workers could not be loaded."
            onRetry={() => void query.refetch()}
          />
        ) : (
          <ListSkeleton rows={2} />
        )
      ) : (
        <>
          {data.queue.queued > 0 && onlineCount === 0 ? (
            <VideoNotice
              tone="warning"
              title={`${data.queue.queued} ${data.queue.queued === 1 ? "job is" : "jobs are"} waiting and no worker is online`}
            >
              New videos stay in processing until a worker starts. On the
              server, run <InlineCode>{MEDIA_WORKER_START_COMMAND}</InlineCode>
            </VideoNotice>
          ) : null}

          <dl className="m-0 grid gap-3 sm:grid-cols-3">
            {QUEUE_FIGURES.map(([key, label]) => (
              <ElevatedCard as="div" key={key} padded>
                <dt className="text-xs font-semibold text-(--muted)">
                  {label}
                </dt>
                <dd className="m-0 mt-1 text-2xl font-semibold text-(--text) tabular-nums">
                  {data.queue[key]}
                </dd>
              </ElevatedCard>
            ))}
          </dl>

          {data.workers.length === 0 ? (
            <EmptyState icon={Cpu} title="No media worker has started yet">
              <p>
                Start one beside the API with{" "}
                <InlineCode>{MEDIA_WORKER_START_COMMAND}</InlineCode>
              </p>
            </EmptyState>
          ) : (
            <WorkersTable workers={data.workers} />
          )}
        </>
      )}
    </div>
  );
}

function WorkersTable({ workers }: { workers: readonly MediaWorker[] }) {
  const head = "px-3 py-3";
  return (
    <ElevatedCard as="div" className="overflow-x-auto">
      <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
        <thead className={tableHeaderClassName}>
          <tr>
            <th scope="col" className="px-5 py-3">
              Worker
            </th>
            <th scope="col" className={head}>
              Version
            </th>
            <th scope="col" className={head}>
              FFmpeg
            </th>
            <th scope="col" className={head}>
              Hardware
            </th>
            <th scope="col" className={head}>
              Tags
            </th>
            <th scope="col" className={head}>
              Running
            </th>
            <th scope="col" className={head}>
              Last seen
            </th>
            <th scope="col" className="px-5 py-3">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {workers.map((worker) => (
            <tr key={worker.id} className={rowDividerClassName}>
              <td className="px-5 py-3 font-semibold text-(--text)">
                {worker.name}
              </td>
              <td className="px-3 py-3 text-(--text-secondary)">
                {worker.version}
              </td>
              <td className="px-3 py-3 text-(--text-secondary)">
                {worker.ffmpegVersion ?? "Unknown"}
              </td>
              <td className="px-3 py-3 text-(--text-secondary)">
                {hardware(worker)}
              </td>
              <td className="px-3 py-3">
                {worker.tags.length ? (
                  <span className="flex flex-wrap gap-1">
                    {worker.tags.map((tag) => (
                      <span key={tag} className={chipClassName}>
                        {tag}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-xs text-(--muted)">None</span>
                )}
              </td>
              <td className="px-3 py-3 text-(--text-secondary) tabular-nums">
                {worker.runningJobs} / {worker.concurrency}
              </td>
              <td className="px-3 py-3 text-(--text-secondary)">
                <TimeAgo value={worker.lastSeenAt} />
              </td>
              <td className="px-5 py-3">
                <StatusChip tone={worker.online ? "success" : "neutral"}>
                  {worker.online ? "Online" : "Offline"}
                </StatusChip>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ElevatedCard>
  );
}
