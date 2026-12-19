import type { Flavour } from "./flavour.ts";

export type PackageJson = Record<string, any>;

/** Builds that ship a 128px marketplace icon in media/. */
const HAS_PNG = ["procodrr"];

const FIXED_SITE_DROPS = ["addSite", "switchSite"];

/** The extension's package.json for one build. */
export function makeManifest(base: PackageJson, flavour: Flavour): object {
  // Every ID in the base says "veolms"; the build's prefix replaces it everywhere.
  const contributes = JSON.parse(
    JSON.stringify(base.contributes).replace(/\bveolms\b/g, flavour.name),
  );
  contributes.viewsContainers.activitybar[0].title = flavour.displayName;
  // One ProCodrr icon: the side bar and the lab and quiz panels show the same mark.
  const mark = `media/${flavour.activityIcon ?? flavour.name}.svg`;
  contributes.viewsContainers.activitybar[0].icon = mark;
  for (const panel of contributes.viewsContainers.panel) panel.icon = mark;
  for (const c of contributes.commands) c.category = flavour.displayName;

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
    contributes,
  };
}
