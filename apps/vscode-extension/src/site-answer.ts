import type { z } from "zod";

type Issue = z.core.$ZodIssue;
type Path = PropertyKey[];

/** The fields to leave out so that only what the schema knows is left; undefined when something else is wrong. */
function unknownFields(issues: Issue[], base: Path = []): Path[] | undefined {
  const found: Path[] = [];
  for (const issue of issues) {
    const at = [...base, ...issue.path];
    if (issue.code === "unrecognized_keys") {
      found.push(...issue.keys.map((key) => [...at, key]));
      continue;
    }
    // No choice fits: the one that fails on new fields alone is the one the site meant.
    const meant =
      issue.code === "invalid_union"
        ? issue.errors
            .map((choice) => unknownFields(choice, at))
            .find((fields) => fields?.length)
        : undefined;
    if (!meant) return undefined;
    found.push(...meant);
  }
  return found;
}

/**
 * What the site sent, checked against the schema. The API's schemas refuse fields they
 * do not know, and an installed extension is older than the site: a field the site added
 * later is left out here, while a missing or wrong one is still refused (undefined).
 */
export function readAnswer<S extends z.ZodType>(
  schema: S,
  value: unknown,
): z.output<S> | undefined {
  let parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const copy: unknown = structuredClone(value);
  // Each round takes at least one field away, so this ends.
  while (!parsed.success) {
    const fields = unknownFields(parsed.error.issues);
    if (!fields?.length) return undefined;
    for (const path of fields) {
      const owner = path
        .slice(0, -1)
        .reduce<unknown>(
          (v, key) => (v as Record<PropertyKey, unknown>)[key],
          copy,
        );
      delete (owner as Record<PropertyKey, unknown>)[path.at(-1)!];
    }
    parsed = schema.safeParse(copy);
  }
  return parsed.data;
}
