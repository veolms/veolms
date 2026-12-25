import type {
  DatabaseExecutor,
  EmailSuppressionReason,
} from "@veolms/database";

/** Addresses in `emails` that must not be mailed, lower-cased. */
export async function listSuppressedEmails(
  database: DatabaseExecutor,
  emails: readonly string[],
): Promise<Set<string>> {
  const wanted = [
    ...new Set(
      emails
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.length > 0),
    ),
  ];
  const suppressed = new Set<string>();
  for (let i = 0; i < wanted.length; i += 1000) {
    const rows = await database
      .selectFrom("email_suppressions")
      .select("email")
      .where("email", "in", wanted.slice(i, i + 1000))
      .execute();
    for (const row of rows) suppressed.add(row.email);
  }
  return suppressed;
}

export interface NewEmailSuppression {
  email: string;
  reason: EmailSuppressionReason;
  /** What reported it: "smtp", "webhook:<provider>", "admin". */
  source: string;
  detail?: string | null;
}

export async function addEmailSuppressions(
  database: DatabaseExecutor,
  inputs: readonly NewEmailSuppression[],
): Promise<void> {
  const rows = new Map(
    inputs.flatMap(({ email: typed, reason, source, detail }) => {
      const email = typed.trim().toLowerCase();
      return email
        ? [[email, { email, reason, source, detail: detail ?? null }] as const]
        : [];
    }),
  );
  if (!rows.size) return;
  await database
    .insertInto("email_suppressions")
    .values([...rows.values()])
    .onConflict((conflict) => conflict.column("email").doNothing())
    .execute();
}

export async function addEmailSuppression(
  database: DatabaseExecutor,
  input: NewEmailSuppression,
): Promise<void> {
  await addEmailSuppressions(database, [input]);
}

export async function removeEmailSuppression(
  database: DatabaseExecutor,
  email: string,
): Promise<void> {
  await database
    .deleteFrom("email_suppressions")
    .where("email", "=", email.trim().toLowerCase())
    .execute();
}
