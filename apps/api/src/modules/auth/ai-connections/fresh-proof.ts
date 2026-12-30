import type { FreshProof } from "@veolms/contracts";
import type { MfaService } from "../mfa/mfa.service.ts";

export type ProofCheck = (
  session: { userId: string; sessionId: string },
  proof: FreshProof,
) => Promise<void>;

/** The passkey or code check of this moment; a wrong one throws. */
export const createProofCheck =
  (
    mfaService: Pick<MfaService, "verifyTotpCode" | "verifyPasskeyLogin">,
  ): ProofCheck =>
  async (session, proof) => {
    if (proof.kind === "code")
      await mfaService.verifyTotpCode({ ...session, code: proof.code });
    else
      await mfaService.verifyPasskeyLogin({
        ...session,
        response: proof.response,
      });
  };
