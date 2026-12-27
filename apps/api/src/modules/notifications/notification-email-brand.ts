import type { DatabaseExecutor } from "@veolms/database";
import type { NotificationEmailBrand } from "./notifications.templates.ts";

/**
 * The academy's name and logo for notification emails. Loaded lazily: the
 * brand service reaches into the auth module, which this module must not
 * import at load time. Without it the emails use the configured name.
 */
export async function loadEmailBrand(
  database: DatabaseExecutor,
): Promise<NotificationEmailBrand | undefined> {
  try {
    const { createAcademyBrandService } =
      await import("../academy/academy-brand.service.ts");
    return await createAcademyBrandService({ database }).getBrand();
  } catch {
    return undefined;
  }
}
