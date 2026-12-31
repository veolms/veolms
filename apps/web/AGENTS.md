# Frontend agent instructions

These instructions apply to every file and feature under `apps/web`. Agents must follow them for all new frontend work and for every frontend file they modify.

## 1. VeoLMS Frontend API & State Management Pattern

Goal: Keep frontend API integration and state management simple, predictable, type-safe, and easy to scale.

### Standard Folder Pattern

```text
src/
├── lib/
│   ├── api-client.ts        # Axios client instance, interceptors, HTTP verbs
│   ├── query-client.ts      # TanStack QueryClient configuration
│   └── api-error.ts         # Standardized ApiError interface & getApiError helper
│
├── services/
│   ├── auth/
│   │   ├── auth.service.ts  # Pure backend API calls (no React hooks)
│   │   ├── auth.keys.ts     # Query key factory
│   │   ├── auth.queries.ts  # TanStack Query read hooks (useQuery)
│   │   ├── auth.mutations.ts# TanStack Query mutation hooks (useMutation)
│   │   └── index.ts         # Public domain barrel export
│   │
│   ├── courses/
│   ├── payments/
│   ├── media/
│   └── ...
│
├── store/
│   ├── ui.store.ts
│   ├── preferences.store.ts
│   └── auth.store.ts        # Shared frontend/client session state only
│
├── auth/
├── courses/
├── learning/
├── settings/
├── workspace/
└── shell/
```

### Layer Responsibilities

- `lib/`: Shared frontend infrastructure (HTTP client, TanStack Query client, error normalization).
- `services/<domain>/`: Backend communication for that domain (service functions, query/mutation hooks, query keys).
- `store/`: Shared frontend-only state (theme, sidebar state, active UI mode).
- `<feature>/`: UI components, pages, local UI logic, styling, feature-specific helpers.

### Main API Flow

```text
UI Component -> TanStack Query Hook -> Service -> API Client -> Backend
```

Example:
`LoginView.tsx` -> `useLogin()` (`auth.mutations.ts`) -> `authService.login()` (`auth.service.ts`) -> `api.post()` (`api-client.ts`) -> `POST /auth/login`

### State Ownership Rules

Use the correct state tool based on data ownership:

- **Server / Backend Data -> TanStack Query**: All data fetched from or synchronized with the backend (`currentUser`, `courses`, `sessions`, `notifications`, `reviews`, etc.).
- **Shared Frontend State -> Store**: Global or cross-component UI state only (`theme`, `sidebar`, `player preferences`, `temporary auth navigation state`).
- **Component State -> useState / useReducer**: State local to a single screen or component (`modal open`, `form field state`, `dropdown toggle`).
- **What a page shows -> the address**: search, filters, order, open tab and open item survive a reload, Back, a shared link and a visit to another section. Use `useAddressFilters`/`useSearchBox` (names and short forms from `ADDRESS_KEYS`; a default is left out; ids through `shortId`/`fullId`) and `usePanelItem`; a page with its own address handling names what the menu brings back with `useReturnAddress`.
  Never name a one-off (a new form, a token, a payment's return) there. Typed words go under `q` only, and whatever sends the address on uses `currentAddressWithoutSearchText`.

### Anti-Duplication Rule (Single Source of Truth)

Never duplicate server data into a global store.

- Avoid: `GET /me` -> TanStack Query -> copy full user object -> `auth.store`.
- Prefer: `GET /me` -> TanStack Query -> UI components consume query hook directly.
- `auth.store.ts` should only contain lightweight client-side authentication flags or temporary tokens if needed.

### Service File Pattern

- `*.service.ts`: Pure async functions making backend requests. No React hooks or component dependencies.
- `*.queries.ts`: TanStack Query read hooks (`useQuery`).
- `*.mutations.ts`: TanStack Query write/action hooks (`useMutation`) with query invalidations.
- `*.keys.ts`: Centralized query key factories using hierarchical tuples:
  ```typescript
  export const authKeys = {
    all: ["auth"] as const,
    me: () => [...authKeys.all, "me"] as const,
    sessions: () => [...authKeys.all, "sessions"] as const,
  };
  ```
- `index.ts`: Public API for the domain. Always import from `@/services/<domain>` or `../services/<domain>`, never deep import internal files from unrelated modules.

### Shared Contracts

Always import DTO request/response types and schemas from `@veolms/contracts`. Do not duplicate backend contracts locally in the frontend.

### Small vs Large Domain Scaling

- **Small Domain**: Start simple with `service.ts` + `use-<domain>.ts` + `index.ts`.
- **Large Domain**: Split into `service.ts`, `keys.ts`, `queries.ts`, `mutations.ts`, `index.ts`.
- Do not over-engineer tiny 1-endpoint domains prematurely.

### Patterns to Avoid

- UI calling `axios` or `api-client` directly.
- Services importing React components or UI stores.
- Features importing another feature's internal non-exported files.
- Duplicating server state into global client stores.
- Inconsistent import paths for the same service.

---

## 2. Required UI & Component Architecture

- Organize code by feature or product module, not by file type alone.
- Keep React components, hooks, utilities, and exceptional styles close to the feature that owns them.
- Build features from small, focused components with one clear responsibility.
- Split large React, TypeScript, and JavaScript files before they become difficult to understand or review.
- Extract repeated UI patterns into reusable components. Do not copy the same markup or long Tailwind class lists across multiple screens.
- Keep feature-specific behavior inside the feature. Move code into shared modules only when it is genuinely reused by multiple features.
- Prefer explicit component APIs and typed variants over scattered conditional class strings.

### Existing design system and component reuse

VeoLMS already has a visual language and a set of reusable UI pieces. New screens must look and behave like the rest of the product. Do not invent a second design style or rebuild controls that already exist.

Before designing or implementing a new screen:

1. Look at nearby existing screens that solve a similar job (settings, lists, filters, forms, modals, drawers, cards, empty states).
2. Search shared UI first: `src/components/` (including `src/components/ui/`), `src/icons/`, and feature components that are already the product pattern.
3. Reuse those components, tokens, spacing, typography, radii, motion, and interaction patterns.
4. Extend an existing component with a typed variant or optional prop when the need is a small, genuine gap.
5. Create a new shared component only when no existing one can reasonably express the UI.

Do not:

- Restyle the same control (button, checkbox, input, drawer, modal, icon) with a new look.
- Duplicate markup or long class lists that already live in a shared component.
- Introduce a parallel icon, color, or motion language.
- Make a new screen feel like a different product.

Match existing screens for hierarchy, density, loading/empty/error treatment, and dark mode. Feature-specific layout is fine; a new visual system is not.

---

## 3. Tailwind-first Styling

- Use Tailwind CSS utilities for all new styling whenever Tailwind can express the design.
- Do not add plain CSS for convenience, familiarity, or to avoid composing Tailwind utilities.
- Do not add new rules to global CSS files.
- Existing CSS is legacy code and may remain unchanged unless the task explicitly requires refactoring it. Do not perform unrelated CSS migrations while implementing a feature.
- When repeated Tailwind classes represent a reusable UI element, create a small reusable component or a typed class/variant helper. Do not solve repetition by moving ordinary component styling into plain CSS.
- Use canonical Tailwind CSS v4 syntax. Prefer custom-property shorthand such as `bg-(--surface)`, `text-(--text)`, and `h-(--panel-height)` over arbitrary values such as `bg-[var(--surface)]`, `text-[var(--text)]`, and `h-[var(--panel-height)]`.
- Prefer Tailwind v4's generated numeric utilities such as `h-18`, `w-59.5`, or `max-w-345` when the value is derived from the spacing scale. Use an arbitrary dimension such as `h-[73px]` only when no canonical utility represents the intentional value.
- Keep arbitrary values for expressions Tailwind cannot represent canonically, including `calc(...)`, `color-mix(...)`, unusual units, and complex grid or shadow declarations.
- Do not use Tailwind's `group-has-[…]` variants. The rule they generate puts `:has()` inside `:is()`, and with such a rule in the stylesheet Chrome restyles the whole page every time any element is added or removed, on every page, whether the class is used there or not (measured 2026-10-13 on a lesson page: about 20 ms per change, 1 ms without them). Write the same condition as an arbitrary variant, `[:where(<the group element>):has(…)_&]:…`, which matches the same elements with the same specificity; `learning/player/MiniPlayerControls.tsx` shows the form. `peer-has-[…]` generates the same shape of rule and should be avoided the same way. Plain `has-[…]` on the element itself is fine.
- After a `:has()`, never end a selector in a bare tag (`[&:has(…)>span]:…`): Chrome then restyles every element of that tag on every page whenever anything is added or removed, which cost 47 of 64 ms per insertion on a lesson page (2026-11-01). Put an `[:where(<parent>):has(…)>&]:…` variant on the child instead. Keep `aria-hidden` and `role` out of `:has()` arguments, and write attributes in per-frame code only when their value changes: with such an argument, any element changing that attribute restyled the whole lesson page (40 to 70 ms).
- Inside a `:has()`, name only an attribute or class of the feature's own that changes rarely (`:has([data-discussion-hub-page])`). No `:not(…)`, no bare tag or `*`, and no attribute the whole app uses (`aria-label`, `aria-expanded`, `data-open`, `disabled`): each change of one, anywhere, had Chrome recheck 115 to 155 elements, and each insertion 100 to 147, on every page (2026-12-02; 2 to 6 without). If none fits, mark the state on the element with a `data-` attribute from React and drop the `:has()`. Splitting a slow rule in two with the same declarations does nothing: the build merges them back into one `:is(…)`.
- A custom property written while the page scrolls or a finger drags must be registered with `@property … { inherits: false }` in `styles/base/registered-properties.css` (never in a feature's own stylesheet: one that arrives later with an `@property` in it restyles the whole page) and read only by the element it is written on. An inherited one restyles everything inside that element at each write: 651 elements per scroll step in a 600-lesson list, 26 without (2026-12-02).
- Never put a plain `:root { … }` rule in a stylesheet that loads after the page has started (a lazy feature's own CSS, or a library's): Chrome restyles every element when it arrives, about 480 ms on a lesson page with a slow processor, often in the middle of a scroll (measured 2026-12-31). `:root[data-…]` is fine. A library that brings one gets it taken out in the build, as in `scripts/swiperRootRulePlugin.ts`.

---

## 4. Plain CSS Exceptions

Plain CSS is allowed only when the required behavior cannot reasonably be implemented with Tailwind CSS, including Tailwind's responsive, state, arbitrary-value, and arbitrary-variant capabilities.

When an exception is necessary:

1. Create a feature-local CSS file owned by that module; never place the rule in a global stylesheet.
2. Import the file only from the feature or component entry point that needs it.
3. Keep selectors narrowly scoped and namespaced to the owning feature.
4. Add only the unsupported CSS behavior; keep all other styling in Tailwind.
5. Briefly document why Tailwind could not express the behavior so future agents do not expand the exception casually.

---

## 5. Maintainability Requirements

- Preserve existing UI, behavior, accessibility, responsiveness, and performance unless the task explicitly changes them.
- Avoid monolithic components and catch-all feature files.
- Keep state and side effects as close as possible to the feature that owns them; extract focused hooks when logic becomes independently reusable or maintainable.
- Use semantic names based on product behavior, not visual accidents or temporary implementation details.
- Avoid hidden coupling between features, broad selectors, and imports that cause one module's styling or behavior to leak into another.
- Do not create unit test cases for frontend work. Browser tests of whole journeys live in `tests/journeys/` and follow the root `AGENTS.md` section "Tests that guard features" (including asking the user, every time a covered feature changes, whether to update its tests). Validate changes with the relevant typecheck, lint, and build checks.

---

## 6. Performance-First Frontend Development

Performance is part of implementing every new or modified frontend feature. Understand the existing architecture, implement the feature, apply optimizations that have a concrete benefit, and verify functionality and performance before considering the work complete. Follow the patterns already used by similar screens and modules; do not introduce a separate performance architecture.

### Evaluate the relevant costs

For each feature, assess the areas that apply:

- **Routes and bundles:** Keep the initial route bundle reasonably small. Use route-level splitting and lazy loading for genuinely heavy or non-critical code; keep first-render dependencies static. Avoid excessive chunks and unnecessary client-side JavaScript.
- **Dependencies and runtime:** Check whether existing utilities or native APIs suffice before adding a package. Consider bundle size, hydration, and runtime overhead.
- **Data:** Fetch only required data, avoid duplicate requests and request waterfalls, parallelize independent requests, and reuse the existing TanStack Query caching and pagination patterns. Do not add another caching system without a demonstrated need.
- **Rendering and lists:** Avoid unnecessary renders. Add `useMemo`, `useCallback`, or `React.memo` only when profiling or the code path gives a concrete reason. Determine likely dataset size and item cost before choosing normal rendering, pagination, infinite scrolling, or virtualization; do not virtualize by default.
- **Images:** Reuse existing image utilities. Lazy-load below-the-fold images, preserve eager/high-priority loading for important above-the-fold or LCP images, use responsive variants when available, reserve layout space, and avoid oversized downloads or high priority on every image.
- **Loading and navigation:** Reuse established skeleton and loading behavior. Do not add a spinner before an existing skeleton or cause a skeleton-to-content double-loading sequence. Prefetch only when it provides a real benefit. Leave the initial application bootstrap/loading workspace unchanged.
- **Styles and responsive behavior:** Keep feature styles scoped and load them only with the feature. Reuse Tailwind and existing CSS patterns, avoid duplicate or global styles, and preserve the current design and mobile behavior. Maintain accessibility without unnecessary runtime code.

Do not optimize blindly or add memoization, virtualization, dynamic imports, lazy loading, caching, prefetching, libraries, or infrastructure without an actual reason. Use the simplest approach that provides a real benefit, and do not rewrite working code unnecessarily.

### Verification and protection

Preserve existing UI, business logic, functionality, responsive behavior, accessibility, authentication and authorization, API behavior, and performance optimizations. After a feature change, verify its functional behavior and, where relevant, inspect bundle/chunk size, network requests, rendering, loading, list and image behavior, CSS loading, route transitions, and runtime performance. Use observable evidence for performance claims; report checks that could not be run, and do not claim an improvement without evidence. Follow the frontend unit-test and validation requirements above.

## 7. Native bridge

Code that talks to the native app (the WebView bridge) follows [docs/native-bridge.md](../../docs/native-bridge.md): which API to use for each job, where the code goes in `src/native-bridge/`, and how to keep native calls from running more than once.

Haptic feedback for a gesture goes through `useHaptics()`, never `navigator.vibrate` or the bridge directly. Which effect to use for which gesture, the rules and the browser fallback: [docs/haptics.md](../../docs/haptics.md).

## 8. Layers and edges

Anything drawn outside the page's normal flow (`fixed`, portalled, `inset-0`, a top or bottom bar, a sheet, a side panel, a full-screen viewer) has two parts that must stay separate:

- **The layer**: its background, tint or backdrop. It reaches the screen's edges and is never shrunk by margins or `top`/`bottom` offsets.
- **The content**: the card, the toolbar, the text. It sits in a padded box inside the layer, never against a screen edge.

Build such surfaces from the shared layer components, which own that split, instead of hand-writing `fixed inset-0` boxes:

| Surface                                                                        | Use                                                                  |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| A modal card on a tinted backdrop (centred, or at the bottom on small screens) | `components/layers/ModalOverlay.tsx`                                 |
| A full-screen viewer, editor or page that takes over the screen                | `components/layers/FullScreenLayer.tsx`                              |
| A bottom sheet or a side drawer                                                | `components/ui/drawer.tsx`                                           |
| A panel sliding in from a side                                                 | `components/SlideOverPanel.tsx`                                      |
| A menu, popover or context menu                                                | `components/ui/dropdown-menu.tsx`, `popover.tsx`, `context-menu.tsx` |

`components/sheet/Sheet.tsx` is the bottom sheet to use where a long list must slide in at once on a slow phone (the Lessons sheet): it opens without a React render and can stay built and drawn while closed. Everything else uses `ui/drawer.tsx`.

Extend a component with a typed variant when a surface needs something it lacks; do not copy its classes into a new hand-built layer. Keep each surface's own behaviour (focus, Escape, dismissal, back navigation, ARIA) with the surface.

The content box is also where the screen's safe-area insets are kept clear (status bar, notch or Dynamic Island, home indicator; 0 on desktop). The shell and the components above handle them; a bespoke surface at a screen edge pads by the `--app-inset-*` tokens itself. Never write raw `env(safe-area-inset-*)`. Rules, recipes and how to check a change: `docs/safe-area-insets.md`.

## Manual commit verification

- Do not add or configure a pre-commit hook for the browser memory regression tests.
- Before creating a commit that includes changes under `apps/web`, manually run the production-browser memory regression test suite in addition to the relevant typecheck, lint, and functional tests.
- Run memory checks against the production build and use the configured per-page baselines and budgets. Include ordinary pages without video and learning pages when they are affected by the change.
- If a memory check fails, do not proceed with the commit. Diagnose whether the failure is a product regression, a test problem, or an unstable measurement; fix the underlying issue and rerun the complete verification until it passes.
- If the memory suite is unavailable or cannot be run, report that clearly and do not claim that commit verification passed.

Before adding plain CSS or growing an already large file, stop and confirm that the change cannot be expressed as Tailwind utilities, a small feature component, a focused hook, or a reusable variant.
