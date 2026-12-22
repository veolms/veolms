import type { Flavour } from "./flavour.ts";
import { logoSvg } from "./logo.ts";

export type PackageJson = Record<string, any>;

/** Builds that ship a 128px marketplace icon in media/. */
const HAS_PNG = ["procodrr"];

/** What people type in the store to find it. */
const STORE_KEYWORDS = [
  "procodrr",
  "learn to code",
  "coding labs",
  "javascript",
  "node.js",
  "quiz",
  "course",
];

const FIXED_SITE_DROPS = ["addSite", "switchSite"];

/** The extension's package.json for one build. */
export function makeManifest(base: PackageJson, flavour: Flavour): object {
  // The base says "veolms" in IDs and file names and "VeoLMS" in names; the build's own replace them.
  const named = (part: unknown) =>
    JSON.parse(
      JSON.stringify(part)
        .replace(/\bveolms\b/g, flavour.name)
        .replace(/\bVeoLMS\b/g, flavour.displayName),
    );
  const contributes = named(base.contributes);

  if (flavour.fixedSite) {
    const dropped = FIXED_SITE_DROPS.map((n) => `${flavour.name}.${n}`);
    const keep = (e: { command: string }) => !dropped.includes(e.command);
    contributes.commands = contributes.commands.filter(keep);
    for (const menu of Object.keys(contributes.menus))
      contributes.menus[menu] = contributes.menus[menu].filter(keep);
  }

  if (flavour.signInHint) {
    const [signIn] = contributes.walkthroughs[0].steps;
    const [, ...buttons] = signIn.description.split("\n");
    signIn.description = [flavour.signInHint, ...buttons].join("\n");
  }

  return {
    name: flavour.name,
    publisher: flavour.publisher,
    displayName: flavour.displayName,
    description: flavour.description,
    version: base.version,
    license: base.license,
    engines: base.engines,
    categories: base.categories,
    ...(flavour.fixedSite && {
      homepage: flavour.fixedSite,
      keywords: STORE_KEYWORDS,
      galleryBanner: { color: "#181a1b", theme: "dark" },
      // Learners ask on the site, where their teachers are.
      qna: false,
      bugs: { url: `${flavour.fixedSite}/support` },
    }),
    ...(HAS_PNG.includes(flavour.name) && {
      icon: `media/${flavour.name}.png`,
    }),
    main: "./extension.js",
    activationEvents: base.activationEvents,
    capabilities: named(base.capabilities),
    contributes,
  };
}

/** The Get started pictures are drawn with ProCodrr's logo; another build gets the plain one, in the theme's text colour. */
export function walkthroughArt(svg: string, name: string): string {
  if (name === "procodrr") return svg;
  const plain = logoSvg(name)
    .replace(/^<svg[^>]*>|<\/svg>$/g, "")
    .replace("currentColor", "var(--vscode-foreground)");
  // A logo is a group, never an <svg> of its own: VS Code's page styles every svg as the whole picture.
  // Its units are ProCodrr's viewBox (156 by 132 from -21.9, 23.2), so the 24px logo is fitted into that box.
  return svg.replace(
    /(<g class="logo"[^>]*>)[\s\S]*?<\/g>/g,
    (_, open) =>
      `${open}<g transform="translate(-9.9 23.2) scale(5.5)">${plain}</g></g>`,
  );
}
