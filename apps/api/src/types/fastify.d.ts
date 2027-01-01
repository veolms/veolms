import "fastify";

interface AuthenticatedUser {
  id: string;
  username: string;
  name: string; // display name
  displayName: string;
  avatarDataUrl: string | null;
  bio: string | null;
  emailPublic: boolean;
  mobilePublic: boolean;
  linkedinUrl: string | null;
  linkedinPublic: boolean;
  githubUrl: string | null;
  githubPublic: boolean;
  websiteUrl: string | null;
  websitePublic: boolean;
  email: string | null;
  emailVerified: boolean;
  phoneNo: string | null;
  mobileVerified: boolean;
  roles: string[];
  totpEnabled: boolean;
  passkeyEnabled: boolean;
  mfaMandatory: boolean;
}

interface ActiveSession {
  id: string;
  user_id: string;
  token_hash: string;
  mfa_verified: boolean;
  revoked_at: Date | null;
  expires_at: Date;
  editor_token_id: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthenticatedUser | null;
    session: ActiveSession | null;
    /**
     * Set by `authenticate` for `Authorization: Bearer veo_ed_...`. Not a
     * sign-in: only `requireUserOrEditor` turns it into `request.user`.
     */
    editorBearer?: { user: AuthenticatedUser; tokenId: string } | null;
  }
}
