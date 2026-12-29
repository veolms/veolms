/**
 * What every site showed before academies had their own branding. A site that
 * was already set up then keeps showing it, item by item, until the owner
 * sets that item or turns it off (Platform > General): see
 * `PublicAcademyBrand.legacyBrand`. A new academy never does.
 *
 * No dependencies: the web app, its build and the API read it.
 */
export const LEGACY_BRAND = {
  name: "ProCodrr",
  companyName: "ProCodrr Labs LLP",
  supportEmail: "contact@procodrr.com",
  homeWelcome: "Welcome to ProCodrr",
  search: {
    title: "Online Programming Courses \u00B7 ProCodrr",
    description:
      "Learn programming online with video courses in JavaScript, TypeScript, Node.js, Next.js and more. Practical lessons, projects and progress tracking on ProCodrr.",
  },
  siteDescription:
    "Continue your courses, track learning progress, and explore practical developer education in ProCodrr.",
  aboutPageName: "About ProCodrr",
  collapsedLogoNote: "Keep the ProCodrr P visible in the compact rail",
  scrollbarThemeNote: "Match the active ProCodrr color theme",
  certificateDesignName: "ProCodrr (built in)",
} as const;
