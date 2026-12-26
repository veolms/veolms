import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router";

import { navigationRoot } from "../shell/navigationPermissions";
import { getUserRoles, readSavedWorkspaceView } from "../shell/workspaceRole";
import { SECTION_RETURN_SESSION_KEY_PREFIX } from "../store/accountBrowserState";
import { authStore, useAuthStore } from "../store/auth.store";
import type { NavigateTo } from "./navigation";
import { resolveSessionTabPath } from "./tabSessionState";

/**
 * Where each menu section was left in this tab, so that the menu goes back to
 * it: its filters, its tab, its open item.
 *
 * Only what a page names itself (`useReturnAddress`) is kept, never the
 * address as it stands. A one-off parameter (a payment's return, a sign-in, a
 * form for something new, a token) is therefore not brought back without
 * anybody listing it. Kept per account and view, and forgotten when the
 * session ends (`accountBrowserState.ts`).
 */
interface SectionReturn {
  path: string;
  search: string;
  /** See `useReturnAddress`. */
  list?: string;
}

/** Menu entries that lie under another entry's address. */
const INNER_SECTIONS = ["/support-inbox/feedback"];

/** The menu entry an address belongs to: "/marketing/leads" → "/marketing". */
function sectionOf(address: string): string {
  const path = address.split(/[?#]/, 1)[0]!;
  return (
    INNER_SECTIONS.find(
      (section) => path === section || path.startsWith(`${section}/`),
    ) ?? navigationRoot(path)
  );
}

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function storageKey(): string | null {
  const { user } = authStore.getState();
  return user
    ? `${SECTION_RETURN_SESSION_KEY_PREFIX}${user.id}:${readSavedWorkspaceView(user.id, getUserRoles(user))}`
    : null;
}

function readRaw(): string | null {
  const key = storageKey();
  if (!key) return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function parse(raw: string | null): Record<string, SectionReturn> {
  try {
    return (JSON.parse(raw ?? "{}") ?? {}) as Record<string, SectionReturn>;
  } catch {
    return {};
  }
}

function remember(path: string, values: URLSearchParams, list?: string) {
  const key = storageKey();
  if (!key) return;
  const raw = readRaw();
  const sections = parse(raw);
  const before = sections[sectionOf(path)];
  const samePage = before?.path === path ? before : undefined;
  // One page may name its parts in several places (its filters, its panel).
  const search = new URLSearchParams(samePage?.search);
  for (const [name, value] of values) {
    if (value) search.set(name, value);
    else search.delete(name);
  }
  sections[sectionOf(path)] = {
    path,
    search: search.toString(),
    list: list ?? samePage?.list,
  };
  const next = JSON.stringify(sections);
  if (next === raw) return;
  try {
    window.sessionStorage.setItem(key, next);
  } catch {
    // Storage unavailable: the menu opens the section as new.
  }
  for (const listener of listeners) listener();
}

/**
 * Names what the menu brings back of the page that calls it: these values of
 * its address (empty or null: not in use) at `path`, else at the address it
 * has now. Name only what shows a view again, never a one-off.
 */
export function useReturnAddress(
  values: Readonly<Record<string, string | null>>,
  {
    path,
    list,
  }: {
    path?: string;
    /**
     * For a page whose open item is in its path: the list's own address.
     * Pressing the section one is in closes the item and keeps the filters.
     */
    list?: string;
  } = {},
) {
  const { pathname } = useLocation();
  const accountId = useAuthStore((state) => state.user?.id);
  const at = path ?? pathname;
  const kept = new URLSearchParams(
    Object.entries(values).map(([name, value]) => [name, value ?? ""]),
  ).toString();
  useEffect(() => {
    // Shown behind a lesson, a page is not where the address says.
    if (!accountId || sectionOf(at) !== sectionOf(pathname)) return;
    remember(at, new URLSearchParams(kept), list);
  }, [accountId, at, kept, list, pathname]);
}

/** Where a menu entry leads, seen from `current` (path and search). */
function resolveMenuAddress(
  destination: string,
  current: string,
  raw: string | null,
): string {
  const section = sectionOf(destination);
  const left = destination === section ? parse(raw)[section] : undefined;
  if (!left) return destination;
  // Settings, Platform and Discussions remember their tab themselves.
  const tab = resolveSessionTabPath(destination);
  if (tab !== destination && tab !== left.path) return destination;
  const search = left.search ? `?${left.search}` : "";
  if (sectionOf(current) !== section) return `${left.path}${search}`;
  if (!left.list) return destination;
  const [path, query] = current.split("?");
  if (path !== left.list) return `${left.list}${search}`;
  // On the list already: only a one-off (the form for a new student) goes.
  const kept = new URLSearchParams(left.search);
  const now = new URLSearchParams(query);
  const oneOffs = [...now.keys()].filter((name) => !kept.has(name));
  if (oneOffs.length === 0) return current;
  for (const name of oneOffs) now.delete(name);
  return `${path}${now.size ? `?${now}` : ""}`;
}

/** Gives the `href` of menu entries: where a press on them leads. */
export function useMenuAddress(): (destination: string) => string {
  const { pathname, search } = useLocation();
  useAuthStore((state) => state.user?.id);
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  return (destination) =>
    resolveMenuAddress(destination, `${pathname}${search}`, raw);
}

/** Opens a menu entry's section as it was left. */
export function openMenuSection(
  navigateTo: NavigateTo | undefined,
  destination: string,
) {
  const { pathname, search } = window.location;
  const address = resolveMenuAddress(
    destination,
    `${pathname}${search}`,
    readRaw(),
  );
  navigateTo?.(
    address,
    address === destination ? undefined : { fromMenu: true },
  );
}
