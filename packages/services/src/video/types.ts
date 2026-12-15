import type { VideoJobEvent } from "@veolms/contracts";
import type { ServerConfig } from "@veolms/config";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

export type VideoDispatchStrategy =
  | "worker"
  | "mediaconvert"
  | "inbuilt"
  | "direct"
  | "api-server"
  | "distributed"
  | "worker-vm"
  | "lambda"
  | "fleet";

export interface VideoDispatchResult {
  /** Provider-assigned job id (e.g. MediaConvert's), for later cancellation. */
  providerJobId?: string;
}

export interface VideoDispatchService {
  dispatch(payload: VideoJobEvent): Promise<VideoDispatchResult | void>;
}

export interface VideoDispatchOptions {
  strategy?: VideoDispatchStrategy;
  config: ServerConfig;
  logger: FastifyBaseLogger;
  triggerUrl?: string;
  lambdaName?: string;
  /**
   * The API's database, for the "worker" strategy's NOTIFY. Without it the
   * built-in workers still find queued jobs by polling.
   */
  database?: Kysely<Database>;
}
