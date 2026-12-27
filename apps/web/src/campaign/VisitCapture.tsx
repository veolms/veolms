import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigation } from "react-router";
import {
  VISIT_LINK_PARAM,
  VISIT_MESSAGE_PARAM,
  type LinkOffer,
} from "@veolms/contracts";

import { resolveMfaSetupView } from "../auth/mfaGate";
import { isStudentCatalogueFilterPath } from "../courses/catalogueRoutes";
import { isFinalRefusal, type ApiError } from "../lib/api-error";
import { useCurrentUser } from "../services/auth";
import {
  useClaimVisits,
  useKnowLinkOffer,
  useRecordVisit,
} from "../services/visits";
import { authStore } from "../store/auth.store";
import { markTabReported, readArrival, type Arrival } from "./arrival";
import { keepLinkOffer, useOfferDisplay } from "./linkOfferStore";
import { OfferCard } from "./OfferCard";

/**
 * Set when this browser's visit was recorded signed out, until it has been
 * tied to an account. The visitor id is in an HttpOnly cookie the page
 * cannot read; this only says whether there is anything to claim.
 */
const CLAIM_PENDING_KEY = "veolms-visit-claim-pending";

function readClaimPending(): boolean {
  try {
    return window.localStorage.getItem(CLAIM_PENDING_KEY) === "1";
  } catch {
    return false;
  }
}

function writeClaimPending(pending: boolean): void {
  try {
    if (pending) window.localStorage.setItem(CLAIM_PENDING_KEY, "1");
    else window.localStorage.removeItem(CLAIM_PENDING_KEY);
  } catch {
    // Without storage the visit is tied only by a later one.
  }
}

// One page load is one arrival: kept outside the component, so it is read
// from the address it opened with and reported once.
let arrival: Arrival | null | undefined;
let reported = false;

/**
 * Lives once in the root. Pages are static files, so the browser reports the
 * visit, from an effect: nothing differs in the first render. The page never
 * waits for the answer, and a failure changes nothing for the visitor.
 */
export function VisitCapture() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const { data: user } = useCurrentUser();
  const { mutateAsync: record } = useRecordVisit();
  const { mutateAsync: claim } = useClaimVisits();
  const knowLinkOffer = useKnowLinkOffer();
  const offerDisplay = useOfferDisplay();
  // The claim sent last, to know whether a newer visit came while it ran.
  const claimedForRef = useRef<{ userId: string } | null>(null);
  // Counts visits answered as signed out, so the claim is looked at again.
  const [signedOutVisits, setSignedOutVisits] = useState(0);
  const [shown, setShown] = useState<{
    offer: LinkOffer;
    pathname: string;
  } | null>(null);

  // The server has the visit (or will never take it), or there is none.
  const [settled, setSettled] = useState(false);

  // A copied address must not carry someone's message; `utm_*` stay. Read
  // from the window: the router's own copy can be a moment behind.
  const removeVisitParams = useEffectEvent(() => {
    const { pathname: path, search: query, hash } = window.location;
    const params = new URLSearchParams(query);
    if (!params.has(VISIT_LINK_PARAM) && !params.has(VISIT_MESSAGE_PARAM)) {
      return;
    }
    params.delete(VISIT_LINK_PARAM);
    params.delete(VISIT_MESSAGE_PARAM);
    const next = params.toString();
    void navigate(
      { pathname: path, search: next ? `?${next}` : "", hash },
      { replace: true, preventScrollReset: true, state },
    );
  });

  // Read by the answer, which may come after the visitor has moved on.
  const showOffer = useEffectEvent((offer: LinkOffer) => {
    setShown({ offer, pathname });
  });

  const report = useEffectEvent((found: Arrival) => {
    reported = true;
    markTabReported();
    const signedOut = !authStore.getState().user;
    record(found.body)
      .then(({ offer }) => {
        setSettled(true);
        if (signedOut) {
          writeClaimPending(true);
          // They may have signed in while the answer was on its way.
          claimedForRef.current = null;
          setSignedOutVisits((count) => count + 1);
        }
        if (!offer) return;
        knowLinkOffer(offer, {
          everyCourse: !/^\/courses\/./u.test(found.body.path),
        });
        keepLinkOffer(offer);
        showOffer(offer);
      })
      .catch((error: ApiError) => {
        // After a lost connection they stay, so a reload tries again.
        // Or after "not now" (401, 408, 429).
        if (isFinalRefusal(error.status)) setSettled(true);
      });
  });

  // On every change of the address: a page that tidies its own parameters
  // at the same moment can put these back. Not while the visitor is on the
  // way to another page: replacing the address would cancel that.
  useEffect(() => {
    if (settled && navigation.state === "idle") removeVisitParams();
  }, [settled, search, navigation.state]);

  useEffect(() => {
    if (reported) return undefined;
    if (arrival === undefined) arrival = readArrival();
    const found = arrival;
    // Nothing to report, so anything a sign-in return brings back can go.
    if (!found) {
      setSettled(true);
      return undefined;
    }
    if (found.direct) {
      // Waits until it is known who is looking.
      if (user === undefined) return undefined;
      if (user) {
        reported = true;
        setSettled(true);
        return undefined;
      }
    }
    // A page opened in the background and never seen is not a visit.
    const reportWhenSeen = () => {
      if (!reported && document.visibilityState === "visible") report(found);
    };
    reportWhenSeen();
    document.addEventListener("visibilitychange", reportWhenSeen);
    return () =>
      document.removeEventListener("visibilitychange", reportWhenSeen);
  }, [user]);

  // Claimed only once two-factor is done: the API refuses it before that.
  const userId = user && resolveMfaSetupView(user) === "done" ? user.id : null;
  useEffect(() => {
    if (!userId || claimedForRef.current?.userId === userId) return;
    if (!readClaimPending()) return;
    const sent = { userId };
    claimedForRef.current = sent;
    claim()
      .then(() => {
        // A newer visit's mark is for its own claim to clear.
        if (claimedForRef.current === sent) writeClaimPending(false);
      })
      .catch(() => undefined);
  }, [userId, claim, signedOutVisits]);

  // Moving to another page puts the card away for good.
  useEffect(() => {
    setShown((current) => (current?.pathname === pathname ? current : null));
  }, [pathname]);

  const offer = shown?.pathname === pathname ? shown.offer : null;
  // The course list and a course page have a working offer in a bar at the top
  // instead. Until the page is there to say so, the card waits, so it never
  // shows for a moment.
  const barHasIt =
    offer?.coupon?.state === "active" &&
    (isStudentCatalogueFilterPath(pathname) ||
      /^\/courses\/./u.test(pathname)) &&
    offerDisplay !== "card";
  return (
    <OfferCard offer={barHasIt ? null : offer} onClose={() => setShown(null)} />
  );
}
