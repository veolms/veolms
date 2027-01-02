import type { Plugin } from "vite";

const SWIPER_STYLES = /[\\/]swiper[\\/]swiper\.css(?:\?|$)/u;
const ROOT_RULE = /:root\s*\{[^}]*\}/u;

/**
 * Leaves the `:root` rule out of Swiper's stylesheet.
 *
 * The rule only sets `--swiper-theme-color`, which the parts of Swiper used
 * here never read. But that stylesheet arrives after the page has started,
 * often during a scroll, and Chrome answers any late stylesheet that has a
 * plain `:root` rule by restyling every element: about 480 ms on a lesson
 * page with a processor slowed down 6 times, against about 20 ms for the same
 * stylesheet without the rule (Chrome 159, 2026-12-31). Registering the
 * property as not inherited does not help.
 */
export function swiperRootRulePlugin(): Plugin {
  return {
    name: "veo-swiper-root-rule",
    enforce: "pre",
    transform(code, id) {
      if (!SWIPER_STYLES.test(id)) return null;
      if (!ROOT_RULE.test(code)) {
        this.error(
          "Swiper's stylesheet has no :root rule any more: remove swiperRootRulePlugin.",
        );
      }
      return { code: code.replace(ROOT_RULE, ""), map: null };
    },
  };
}
