import type { Database } from "@veolms/database";
import type { Insertable } from "kysely";

import type { Executor } from "../shared/repository.types.ts";

type SelfHostStorageSettingsTable = Database["self_host_storage_settings"];

export function findAcademy(database: Executor) {
  return database.selectFrom("academy").selectAll().executeTakeFirst();
}

export async function upsertAcademy(
  database: Executor,
  input: {
    id: string;
    name: string;
    logoUrl: string | null;
    customDomain: string | null;
    exists: boolean;
  },
): Promise<void> {
  const values = {
    name: input.name,
    logo_url: input.logoUrl,
    custom_domain: input.customDomain,
    updated_at: new Date(),
  };

  if (input.exists) {
    await database
      .updateTable("academy")
      .set(values)
      .where("id", "=", input.id)
      .execute();
    return;
  }

  await database
    .insertInto("academy")
    .values({ id: input.id, ...values, setup_completed: false })
    .execute();
}

export async function markSetupCompleted(
  database: Executor,
  academyId: string,
): Promise<void> {
  await database
    .updateTable("academy")
    .set({ setup_completed: true, updated_at: new Date() })
    .where("id", "=", academyId)
    .execute();
}

export function findStorageSettings(database: Executor) {
  return database
    .selectFrom("self_host_storage_settings")
    .selectAll()
    .where("id", "=", true)
    .executeTakeFirst();
}

export async function saveStorageSettings(
  database: Executor,
  values: Omit<Insertable<SelfHostStorageSettingsTable>, "id">,
): Promise<void> {
  await database
    .insertInto("self_host_storage_settings")
    .values({ id: true, ...values })
    .onConflict((oc) => oc.column("id").doUpdateSet(values))
    .execute();
}
