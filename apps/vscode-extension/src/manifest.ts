import type { Flavour } from "./flavour.ts";

export type PackageJson = Record<string, any>;

/** Builds that ship a 128px marketplace icon in media/. */
const HAS_PNG = ["procodrr"];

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

  return {
    name: flavour.name,
    publisher: flavour.publisher,
    displayName: flavour.displayName,
    description: flavour.description,
    version: base.version,
    license: base.license,
    engines: base.engines,
    categories: base.categories,
    ...(HAS_PNG.includes(flavour.name) && {
      icon: `media/${flavour.name}.png`,
    }),
    main: "./extension.js",
    activationEvents: base.activationEvents,
    capabilities: named(base.capabilities),
    contributes,
  };
}
