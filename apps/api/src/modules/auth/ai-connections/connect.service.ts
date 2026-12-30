import type {
  AiConnectionScope,
  AiConsentPreviewRequest,
  AiConsentPreviewResponse,
  AiConsentRequest,
  CreateAiKeyRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import type { PlatformSettingsService } from "../../platform/index.ts";
import type { MfaService } from "../mfa/mfa.service.ts";
import type { OAuthService } from "../oauth-server/oauth-server.service.ts";
import type { AiConnectionService } from "./ai-connections.service.ts";
import { publishConnected } from "./connected-notice.ts";
import { assertStillAllowed } from "./connection-turns.ts";
import { createProofCheck } from "./fresh-proof.ts";

const REFUSALS = {
  switched_off: ["AI_APPS_OFF", "Connected AI apps are turned off."],
  not_staff: ["AI_APPS_NOT_STAFF", "Connected apps are for staff."],
  needs_mfa: [
    "AI_APPS_NEEDS_MFA",
    "Set up a passkey or an authenticator app first.",
  ],
} as const;

/** Reading always, and the rest where it was ticked. */
const scopesOf = (ticked: { write: boolean; confirm: boolean }) => {
  const scopes: AiConnectionScope[] = ["procodrr.read"];
  if (ticked.write) scopes.push("procodrr.write");
  if (ticked.confirm) scopes.push("procodrr.confirm");
  return scopes;
};

/** What an app asks for; everything when it does not say. */
const askedScopes = (scope: string | undefined) => {
  const asked = scope?.split(" ").filter(Boolean) ?? [];
  const wants = (name: AiConnectionScope) =>
    asked.length === 0 || asked.includes(name);
  return scopesOf({
    write: wants("procodrr.write"),
    confirm: wants("procodrr.confirm"),
  });
};

/** What a person does in ProCodrr to connect an AI app. */
export function createConnectService({
  database,
  connections,
  oauth,
  mfaService,
  platformSettings,
  issuer,
}: {
  database: Kysely<Database>;
  connections: AiConnectionService;
  oauth: Pick<OAuthService, "checkAsk" | "createCode">;
  mfaService: Pick<MfaService, "verifyTotpCode" | "verifyPasskeyLogin">;
  platformSettings: Pick<PlatformSettingsService, "allowsAiApps">;
  /** Our name as a sign-in server. */
  issuer: string;
}) {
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

  const verifyProof = createProofCheck(mfaService);
  const checkProof = async (...proof: Parameters<typeof verifyProof>) => {
    await verifyProof(...proof);
    return new Date();
  };

  async function makeKey(
    session: { userId: string; sessionId: string },
    { name, write, confirm, proof }: CreateAiKeyRequest,
  ) {
    await assertEligible(session.userId);
    const mfaAt = await checkProof(session, proof);
    const scopes = scopesOf({ write, confirm });
    return await database.transaction().execute(async (trx) => {
      await assertStillAllowed(trx, session, proof);
      const made = await connections.createKey(
        { userId: session.userId, appName: name, scopes, mfaAt },
        trx,
      );
      await publishConnected(trx, session.userId, made.connection);
      return made;
    });
  }

  /** What the consent page shows; it is shown every time, for every app. */
  async function previewConsent(
    userId: string,
    ask: AiConsentPreviewRequest,
  ): Promise<AiConsentPreviewResponse> {
    const state = await eligibility(userId);
    return {
      ...(await oauth.checkAsk(ask, state === "ok")),
      scopes: askedScopes(ask.scope),
      eligibility: state,
    };
  }

  /** Allow or Cancel on that page: where the browser goes next. */
  async function answerConsent(
    session: { userId: string; sessionId: string },
    ask: AiConsentRequest,
  ): Promise<{ redirectTo: string }> {
    if (ask.allow) await assertEligible(session.userId);
    await oauth.checkAsk(ask, ask.allow);
    const back = new URL(ask.redirectUri);
    if (ask.state !== undefined) back.searchParams.set("state", ask.state);
    // RFC 9207: the app can tell which server answered. ChatGPT needs it for
    // its one fixed return address.
    back.searchParams.set("iss", issuer);
    if (!ask.allow || !ask.proof) {
      back.searchParams.set("error", "access_denied");
      return { redirectTo: back.href };
    }
    const { proof } = ask;
    const mfaAt = await checkProof(session, proof);
    const asked = askedScopes(ask.scope);
    const code = await database.transaction().execute(async (trx) => {
      await assertStillAllowed(trx, session, proof);
      return await oauth.createCode(
        {
          userId: session.userId,
          clientId: ask.clientId,
          redirectUri: ask.redirectUri,
          codeChallenge: ask.codeChallenge,
          scopes: scopesOf(ask).filter((scope) => asked.includes(scope)),
          mfaAt,
        },
        trx,
      );
    });
    back.searchParams.set("code", code);
    return { redirectTo: back.href };
  }

  return { makeKey, previewConsent, answerConsent };
}

export type ConnectService = ReturnType<typeof createConnectService>;
