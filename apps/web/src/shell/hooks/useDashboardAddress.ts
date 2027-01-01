import { useLayoutEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { LOGIN_DIALOG_PARAM } from "../../routing/routeAccess";
import { normalizeNavigationPath } from "../../routing/routeDescriptors";

export const DASHBOARD_PATH = "/dashboard";

/** Whether this address is the team's dashboard rather than the home. */
export function isDashboardAddress(pathname: string): boolean {
  return normalizeNavigationPath(pathname) === DASHBOARD_PATH;
}

export interface UseDashboardAddressArgs {
  page: string;
  /** The account is in its creator view, or is expected to be. */
  creatorView: boolean;
  isAuthenticated: boolean;
  /** The account's saved view has been read, so `creatorView` is final. */
  isWorkspaceRoleHydrated: boolean;
}

/**
 * Keeps each home at its own address: the dashboard at /dashboard, the
 * guest's and the learner's home at "/".
 *
 * A team member in the creator view who opens "/" (a bookmark, the logo,
 * signing in) is moved to /dashboard; anyone else on /dashboard is moved to
 * "/", once their view is known. Both are layout effects, so the address
 * changes before the page is painted, and both pages are the shell's
 * "home", so the dashboard's placeholder is the same element on either side
 * of the move and nothing is drawn twice.
 */
export function useDashboardAddress({
  page,
  creatorView,
  isAuthenticated,
  isWorkspaceRoleHydrated,
}: UseDashboardAddressArgs): void {
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = normalizeNavigationPath(location.pathname);
  useLayoutEffect(() => {
    if (page !== "home") return;
    // Signing in from the login pop-up over "/" returns to `returnTo`
    // afterwards; moved first, the account lost its way there. Only while
    // the pop-up is open: a `returnTo` left alone in the address kept a
    // signed-in creator on the dashboard's placeholder at "/".
    if (new URLSearchParams(location.search).has(LOGIN_DIALOG_PARAM)) return;
    const target =
      // Only once the session is confirmed: a remembered dashboard home
      // with a session that has since expired belongs on the guest home,
      // not on /dashboard's sign-in prompt.
      pathname === "/" && isAuthenticated && creatorView
        ? DASHBOARD_PATH
        : pathname === DASHBOARD_PATH &&
            isAuthenticated &&
            isWorkspaceRoleHydrated &&
            !creatorView
          ? "/"
          : null;
    if (!target) return;
    void navigate(`${target}${location.search}${location.hash}`, {
      replace: true,
    });
  }, [
    creatorView,
    isAuthenticated,
    isWorkspaceRoleHydrated,
    location.hash,
    location.search,
    navigate,
    page,
    pathname,
  ]);
}
