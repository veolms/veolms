import { onCacheInvalidation, cacheTags } from "@veolms/api-core";
import type { FastifyRequest } from "fastify";

import { editorBearerToken } from "../../../middlewares/auth.middleware.ts";
import type { SessionService } from "../session/session.service.ts";

/**
 * Live connections (chat, notifications, video progress) outlast the check
 * their request passed. A sign-out or a change to an account clears that
 * account's cached sign-ins in every API process; the open connections of
 * that account are then checked again at once, and closed when their
 * sign-in has ended. Should that message get lost, a stream still ends by
 * its own regular check or time limit.
 */
const watching = new Map<string, Set<() => void>>();

onCacheInvalidation((tags) => {
  for (const tag of tags) for (const check of watching.get(tag) ?? []) check();
});

/** Calls `close` once the request's sign-in ends; returns how to stop. */
export type WatchSignIn = (
  request: FastifyRequest,
  close: () => void,
) => () => void;

/** Whether the sign-in a request came with (cookie or editor token) is good. */
async function stillSignedIn(
  sessionService: SessionService,
  request: FastifyRequest,
): Promise<boolean> {
  const cookie = request.cookies["veolms-session"];
  if (cookie) {
    const context = await sessionService.authenticate(cookie);
    return context?.user.id === request.user?.id;
  }
  const raw = editorBearerToken(request);
  if (!raw) return false;
  const found = await sessionService.authenticateEditorBearer(raw);
  return found?.tokenId === request.editorBearer?.tokenId;
}

export function createSignInWatch(sessionService: SessionService): WatchSignIn {
  return (request, close) => {
    const tags = [
      cacheTags.user(request.user!.id),
      ...(request.session ? [cacheTags.session(request.session.id)] : []),
    ];
    let running = false;
    let again = false;
    let stopped = false;

    async function check() {
      // Asked for while one runs: that one may have read the sign-in as it
      // was before the change committed, so it is read once more.
      again = true;
      if (running) return;
      running = true;
      try {
        while (again && !stopped) {
          again = false;
          if (!(await stillSignedIn(sessionService, request))) {
            stop();
            close();
          }
        }
      } catch {
        // Can't tell right now (database busy): the next check will.
      } finally {
        running = false;
      }
    }
    const onChange = () => void check();

    function stop() {
      stopped = true;
      for (const tag of tags) {
        const checks = watching.get(tag);
        checks?.delete(onChange);
        if (checks?.size === 0) watching.delete(tag);
      }
    }

    for (const tag of tags) {
      const checks = watching.get(tag) ?? new Set();
      watching.set(tag, checks.add(onChange));
    }
    // Ended between the request's own check and now.
    onChange();
    return stop;
  };
}
