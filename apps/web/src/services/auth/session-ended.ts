import type { QueryClient } from "@tanstack/react-query";
import type { CurrentUserResponse } from "@veolms/contracts";
import { isEditorEmbed } from "@veolms/webview-bridge";

import { buildLoginPath } from "../../routing/routeAccess";
import { authStore } from "../../store/auth.store";
import { authKeys } from "./auth.keys";
import { authService } from "./auth.service";

/**
 * The server said over the live stream that this tab's sign-in is over
 * (staff changed the account's email or number, a sign-out in another
 * tab). The tab goes to the sign-in page with a full page load, which also
 * drops everything it had loaded for the account.
 *
 * Asked again first: the same browser may have signed in once more, and a
 * sign-out in this very tab is already dealt with.
 */
export async function leaveEndedSession(
  queryClient: QueryClient,
): Promise<void> {
  const shown = () =>
    queryClient.getQueryData<CurrentUserResponse>(authKeys.me())?.id;
  const before = shown();
  if (!before) return;
  try {
    if ((await authService.getMe())?.id === before) return;
  } catch {
    // Can't tell right now; the next request that is refused will.
    return;
  }
  // Signed out, or in as someone else, by this tab meanwhile.
  if (shown() !== before) return;
  authStore.clearAuth();
  queryClient.setQueryData(authKeys.me(), null);
  const { pathname, search } = window.location;
  // The panel inside a code editor has a signed-out page of its own.
  window.location.replace(
    isEditorEmbed()
      ? "/editor/signed-out?embed=editor"
      : buildLoginPath(`${pathname}${search}`),
  );
}
