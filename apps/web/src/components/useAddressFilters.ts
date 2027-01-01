import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigation, useSearchParams } from "react-router";

import { DEFAULT_DEBOUNCE_DELAY_MS } from "../hooks/useDebounce";
import { useReturnAddress } from "../routing/sectionReturn";
import { withKeepScroll } from "../shell/applicationScroll";
import { fullId, shortId } from "./addressIds";
import type { MultiSelectValue } from "./MultiSelectFilter";

/**
 * What a list's filters are called in the address, the same on every page; a
 * new page picks from here. Values are plain short words, a default is left
 * out, and ids are written with `shortId`. (Orders reads its own in
 * `ordersFilterModel.ts`; the names agree.)
 */
export const ADDRESS_KEYS = {
  /** The search text. It is left out of reports by this name (`lib/currentAddress.ts`). */
  search: "q",
  /** Several choices (`writeSelection`); the `x…` beside it is "1" for "all except these". */
  status: "status",
  exceptStatus: "xs",
  course: "course",
  exceptCourse: "xc",
  coupon: "coupon",
  exceptCoupon: "xk",
  country: "country",
  exceptCountry: "xn",
  type: "type",
  exceptType: "xt",
  category: "category",
  exceptCategory: "xg",
  rating: "rating",
  exceptRating: "xr",
  /** Who it is given to. */
  assignee: "assignee",
  exceptAssignee: "xa",
  priority: "priority",
  exceptPriority: "xp",
  /** Which of the page's two lists (Live: meetings or workshops). */
  kind: "kind",
  /** The tab of the open item's panel. */
  tab: "tab",
  /** In the open item's panel: who is looked for, and how they came in. */
  person: "pq",
  way: "way",
  exceptWay: "xw",
  /** The order, with "-" before it when turned round (`-newest`). */
  sort: "sort",
} as const;

const FILTER_NAMES = Object.values(ADDRESS_KEYS);

/** Whether two queries differ in list filters alone: what is open stays open. */
export function differInFiltersOnly(before: string, after: string) {
  const rest = (search: string) => {
    const params = new URLSearchParams(search);
    for (const name of FILTER_NAMES) params.delete(name);
    params.sort();
    return params.toString();
  };
  return rest(before) === rest(after);
}

/**
 * A list's filters, kept in the address so that Back, a reload, a shared link
 * and the menu return to them. A change replaces the entry, as on Orders: Back
 * leaves the list rather than stepping through every filter.
 */
export function useAddressFilters<Key extends string>(
  keys: readonly Key[],
  returnTo?: Parameters<typeof useReturnAddress>[1],
) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(
    keys.map((key) => [key, params.get(key) ?? ""]),
  ) as Record<Key, string>;
  useReturnAddress(values, returnTo);
  const set = useCallback(
    (changes: Partial<Record<Key, string>>) =>
      setParams(
        () => {
          // The bar, not the last render: that one is behind for a moment, and
          // a second change right after the first would undo it.
          const next = new URLSearchParams(window.location.search);
          for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value as string);
            else next.delete(key);
          }
          return next;
        },
        {
          replace: true,
          preventScrollReset: true,
          state: withKeepScroll(null),
        },
      ),
    [setParams],
  );
  return [values, set] as const;
}

/** Every choice taken away by hand, where a list opens on some of them. */
const NONE_CHOSEN = "all";

/**
 * Several choices of one filter, read from the address as Orders has them:
 * `status=active.draft`, `xs=1` for "all except these", nothing for the ones
 * the list opens on (`initial`), `status=all` for none chosen. A comma between
 * them is read too; a choice that is not `known` is ignored. Ids are written
 * short and read in both forms.
 */
export function readSelection(
  chosen: string,
  except: string,
  known: readonly string[],
  initial: readonly string[] = [],
): MultiSelectValue {
  const named = chosen.split(/[.,]/).map(fullId);
  const selected = known.filter((id) => named.includes(id));
  return {
    selected:
      selected.length > 0 || chosen === NONE_CHOSEN ? selected : [...initial],
    mode: except === "1" ? "exclude" : "include",
  };
}

/** The same, to write: the values of the filter's two names. */
export function writeSelection(
  { selected, mode }: MultiSelectValue,
  initial: readonly string[] = [],
) {
  const untouched =
    selected.length === initial.length &&
    selected.every((id) => initial.includes(id));
  return {
    // The dot is a character an address leaves as it is.
    chosen: untouched ? "" : selected.map(shortId).join(".") || NONE_CHOSEN,
    // Nothing ticked is no filter, whichever way the switch stands.
    except: selected.length > 0 && mode === "exclude" ? "1" : "",
  };
}

function without(search: string, names: readonly string[]) {
  if (names.length === 0) return search;
  const params = new URLSearchParams(search);
  for (const name of names) params.delete(name);
  return params.toString();
}

/**
 * A search box over a search kept elsewhere (the address): the text shows at
 * once and is saved when typing rests; a search changed from outside (Back, a
 * link, "Clear filters") shows in the box. `writtenByPage`: names the page
 * writes in the address itself, which the router does not know of.
 */
export function useSearchBox(
  saved: string,
  save: (search: string) => void,
  writtenByPage: readonly string[] = [],
) {
  const [text, setText] = useState(saved);
  // Typed and not saved yet.
  const typed = useRef(false);
  // Saved from here and not come back as `saved` yet: more may be typed by then.
  const sent = useRef<string[]>([]);
  const location = useLocation();
  const { state } = useNavigation();

  useEffect(() => {
    const own = sent.current.indexOf(saved);
    if (own >= 0) sent.current.splice(0, own + 1);
    else {
      typed.current = false;
      setText(saved);
    }
  }, [saved]);

  useEffect(() => {
    if (!typed.current || state !== "idle") return undefined;
    const search = text.trim();
    const timer = window.setTimeout(
      () => {
        // The page is on its way elsewhere (an item opens): saving now would
        // call that off. This runs again on arrival.
        if (
          window.location.pathname !== location.pathname ||
          without(window.location.search, writtenByPage) !==
            without(location.search, writtenByPage)
        )
          return;
        typed.current = false;
        if (search === (sent.current.at(-1) ?? saved)) return;
        sent.current.push(search);
        save(search);
      },
      search ? DEFAULT_DEBOUNCE_DELAY_MS : 0,
    );
    return () => window.clearTimeout(timer);
    // Follows the typing and the address only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, state, location]);

  return {
    text,
    type: (next: string) => {
      typed.current = true;
      setText(next);
    },
    /** Empties the box alone, for a caller that clears the search with the rest. */
    empty: () => {
      typed.current = false;
      setText("");
    },
  };
}
