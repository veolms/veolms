import type {
  AiConnection,
  AiConnectionScope,
  CreateAiKeyRequest,
  FreshProof,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely, Transaction } from "kysely";
import { createOutboxService } from "../../../events/outbox.service.ts";
import { AppError } from "../../../lib/errors.ts";
import type { PlatformSettingsService } from "../../platform/index.ts";
import type { MfaService } from "../mfa/mfa.service.ts";
import type { AiConnectionService } from "./ai-connections.service.ts";

const REFUSALS = {
  switched_off: ["AI_APPS_OFF", "Connected AI apps are turned off."],
  not_staff: ["AI_APPS_NOT_STAFF", "Connected apps are for staff."],
  needs_mfa: [
    "AI_APPS_NEEDS_MFA",
    "Set up a passkey or an authenticator app first.",
  ],
} as const;

/** What a person does in ProCodrr to connect an AI app. */
export function createConnectService({
  database,
  connections,
  mfaService,
  platformSettings,
}: {
  database: Kysely<Database>;
  connections: AiConnectionService;
  mfaService: Pick<MfaService, "verifyTotpCode" | "verifyPasskeyLogin">;
  platformSettings: Pick<PlatformSettingsService, "allowsAiApps">;
}) {
  const outbox = createOutboxService();

  /** Whether the person may connect an app now, and if not, why. */
  async function eligibility(userId: string) {
    if (!(await platformSettings.allowsAiApps()))
      return "switched_off" as const;
    return (await connections.accountState(userId)).state;
  }

  async function assertEligible(userId: string): Promise<void> {
    const state = await eligibility(userId);
    if (state === "ok") return;
    const [code, message] = REFUSALS[state];
    throw new AppError(403, code, message);
  }

  /** The passkey or code check of this moment; a wrong one throws. */
  async function checkProof(
    session: { userId: string; sessionId: string },
    proof: FreshProof,
  ): Promise<Date> {
    if (proof.kind === "code")
      await mfaService.verifyTotpCode({ ...session, code: proof.code });
    else
      await mfaService.verifyPasskeyLogin({
        ...session,
        response: proof.response,
      });
    return new Date();
  }

  /** Tells the person, in the app and by email, in the same transaction. */
  async function publishConnected(
    trx: Transaction<Database>,
    userId: string,
    connection: Pick<AiConnection, "id" | "appName" | "returnHost">,
  ): Promise<void> {
    await outbox.publish(trx, {
      type: "auth.ai_app_connected",
      version: 1,
      dedupeKey: `auth.ai_app_connected:${connection.id}`,
      occurredAt: new Date(),
      payload: {
        recipientUserId: userId,
        connectionId: connection.id,
        appName: connection.appName,
        returnHost: connection.returnHost,
      },
    });
  }

  async function makeKey(
    session: { userId: string; sessionId: string },
    { name, write, confirm, proof }: CreateAiKeyRequest,
  ) {
    await assertEligible(session.userId);
    const mfaAt = await checkProof(session, proof);
    const scopes: AiConnectionScope[] = ["procodrr.read"];
    if (write) scopes.push("procodrr.write");
    if (confirm) scopes.push("procodrr.confirm");
    return await database.transaction().execute(async (trx) => {
      const made = await connections.createKey(
        { userId: session.userId, appName: name, scopes, mfaAt },
        trx,
      );
      await publishConnected(trx, session.userId, made.connection);
      return made;
    });
  }

  return { eligibility, makeKey };
}

export type ConnectService = ReturnType<typeof createConnectService>;
