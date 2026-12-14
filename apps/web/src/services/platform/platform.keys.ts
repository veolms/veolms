export const platformKeys = {
  all: ["platform"] as const,
  settings: () => [...platformKeys.all, "settings"] as const,
  googleSignInStatus: () =>
    [...platformKeys.all, "google-sign-in-status"] as const,
  publicSettings: () => [...platformKeys.all, "public-settings"] as const,
  staticSiteRebuild: () =>
    [...platformKeys.all, "static-site-rebuild"] as const,
};
