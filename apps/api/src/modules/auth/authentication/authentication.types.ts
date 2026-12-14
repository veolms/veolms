export interface CreateUserInput {
  email: string | null;
  phoneNo: string | null;
  username: string;
  displayName: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  oauth?:
    | {
        provider: string;
        providerUserId: string;
        /** The address the provider reported, kept on the link. */
        providerEmail?: string | undefined;
      }
    | undefined;
  /** The OAuth provider's own profile photo URL, if it exposed one. Gets
   * downloaded into R2; falls back to a DiceBear default on any failure. */
  avatarSourceUrl?: string | undefined;
  /** Identifies the provider-owned avatar namespace when an OAuth photo is
   * successfully downloaded. */
  avatarSource?: "google" | "github" | undefined;
  /**
   * Lets this call create the platform's first account, which is granted the
   * administrator role. Only the setup-token flow sets it; ordinary
   * registration and OAuth sign-up are refused while no account exists.
   */
  allowBootstrapAdmin?: boolean | undefined;
}
