import type {
  StudentDeleteRequest,
  StudentDeletionPreview,
} from "@veolms/contracts";
import { CHECKOUT_WINDOW_SECONDS } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { evictCachedUserSessions } from "../auth/index.ts";
import { avatarStoragePrefix } from "../avatars/index.ts";
import { listOrdersAwaitingPayment } from "../commerce/orders/order.repository.ts";
import { CHECKOUT_WINDOW_GRACE_SECONDS } from "../commerce/shared/open-orders.ts";
import {
  listDuplicatePurchases,
  listStuckManualTransfers,
  listSurplusPaymentsToReturn,
} from "../commerce/orders/needs-refund.repository.ts";
import { findStudentByUsername } from "../students/students.repository.ts";
import {
  holdAccountToClose,
  recordClosing,
  studentNotFound,
  type ClosingActor,
} from "./account-closing.service.ts";
import * as repository from "./account-deletion.repository.ts";

const DEADLOCK = "40P01";
const TRIES = 3;

/**
 * Someone writing to the learner right now can hold what this needs next
 * while waiting for the account. The database ends one of the two; nothing
 * was changed, so it is done again.
 */
async function afterDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code !== DEADLOCK || attempt === TRIES) throw error;
    }
  }
}

/** On "Needs refund": without a name, nobody knows whom to pay back. */
async function isOwedMoney(
  trx: Transaction<Database>,
  userId: string,
): Promise<boolean> {
  const theirs = { userId, limit: 1 };
  if ((await listSurplusPaymentsToReturn(trx, theirs)).length > 0) return true;
  if ((await listStuckManualTransfers(trx, theirs)).length > 0) return true;
  const twice = await listDuplicatePurchases(trx, { userId });
  return twice.courses.length > 0 || twice.bundles.length > 0;
}

export function createAccountDeletionService({
  database,
  leaveLiveClasses,
}: {
  database: Kysely<Database>;
  leaveLiveClasses: (userId: string) => Promise<void>;
}) {
  async function refuseWhileNeeded(
    trx: Transaction<Database>,
    userId: string,
  ): Promise<void> {
    if (await repository.ownsAcademyContent(trx, userId)) {
      throw new AppError(
        409,
        "ACCOUNT_OWNS_CONTENT",
        "This person made courses, questions, files or workshops. Deleting the account would delete those too. Deactivate it instead.",
      );
    }
    await repository.lockOrders(trx, userId);
    const now = new Date();
    const window = CHECKOUT_WINDOW_SECONDS + CHECKOUT_WINDOW_GRACE_SECONDS;
    const paying = await listOrdersAwaitingPayment(trx, {
      userId,
      now,
      handedOutSince: new Date(now.getTime() - window * 1000),
      manualPaymentSince: new Date(0),
    });
    if (
      paying.length > 0 ||
      (await repository.hasOpenMoney(trx, userId)) ||
      (await isOwedMoney(trx, userId))
    ) {
      throw new AppError(
        409,
        "ACCOUNT_HAS_OPEN_PAYMENT",
        "A payment or refund for this person is not finished. Settle it under Orders first, then delete the account.",
      );
    }
  }

  /** What would be erased, in numbers. */
  async function preview(username: string): Promise<StudentDeletionPreview> {
    const student = await findStudentByUsername(database, username, {
      closedToo: true,
    });
    if (!student) throw studentNotFound();
    return {
      studentId: student.id,
      username: student.username,
      ...(await repository.countForDeletion(database, student.id)),
    };
  }

  async function erase(
    trx: Transaction<Database>,
    userId: string,
    confirmUsername: string,
    actor: ClosingActor,
  ): Promise<void> {
    const account = await holdAccountToClose(trx, userId, actor.id);
    const person = await trx
      .selectFrom("users")
      .select(["username", "display_name", "phone_verified_at"])
      .where("id", "=", userId)
      .executeTakeFirstOrThrow();
    // Read again under the lock: they may just have renamed themselves.
    if (
      confirmUsername.replace(/^@/u, "").toLowerCase() !==
      person.username.toLowerCase()
    ) {
      throw new AppError(
        409,
        "USERNAME_DOES_NOT_MATCH",
        "The username you typed is not this person's username.",
      );
    }
    await refuseWhileNeeded(trx, userId);
    const counts = await repository.countForDeletion(trx, userId);

    const paymentsKeeper = await repository.createDeletedUser(trx);
    let postsKeeper: Promise<string> | undefined;
    const keeper = () => (postsKeeper ??= repository.createDeletedUser(trx));

    const files = await repository.invoiceFileKeys(trx, userId);
    await repository.keepPaymentsNameless(trx, userId, paymentsKeeper);
    await repository.eraseCertificatesAndEnrollments(trx, userId);
    const erased = {
      id: userId,
      username: person.username,
      displayName: person.display_name,
      email: account.email,
      phone: person.phone_verified_at ? account.phone_no : null,
    };
    const whatsAppChats = await repository.eraseContactRecords(trx, erased);
    const posts = await repository.erasePosts(
      trx,
      userId,
      person.username,
      keeper,
    );
    const support = await repository.eraseSupport(trx, userId, keeper);
    const taskLinks = await repository.eraseWordsInTasks(trx, userId);
    const taskFiles = await repository.eraseTaskFiles(trx, userId, keeper);
    const messages = await repository.findMessages(trx, userId);
    await repository.eraseNotices(trx, erased, {
      ids: [
        ...posts.postIds,
        ...support.ticketIds,
        ...whatsAppChats,
        ...(await repository.veoChats(trx, userId)),
        ...messages.map((message) => message.id),
      ],
      links: [...messages.map((message) => message.link), ...taskLinks],
    });
    const chatFiles = await repository.eraseChat(trx, userId, erased, keeper);
    await repository.saveFilesToDelete(trx, [
      ...files,
      ...posts.fileKeys,
      ...support.fileKeys,
      ...taskFiles,
      ...chatFiles,
    ]);
    // Every picture they ever used: their id is in the folder's name.
    await repository.saveFolderToDelete(trx, avatarStoragePrefix(userId));

    await repository.deleteUserRow(trx, userId);
    await recordClosing(trx, actor, {
      action: "student.deleted",
      subjectUserId: paymentsKeeper,
      details: { ...counts },
    });
  }

  async function remove(
    username: string,
    input: StudentDeleteRequest,
    actor: ClosingActor,
  ): Promise<void> {
    const student = await findStudentByUsername(database, username, {
      closedToo: true,
    });
    // Another account by now: the one that was shown is gone.
    if (!student || student.id !== input.studentId) throw studentNotFound();
    await afterDeadlock(() =>
      database
        .transaction()
        .execute((trx) => erase(trx, student.id, input.confirmUsername, actor)),
    );
    evictCachedUserSessions(student.id);
    await leaveLiveClasses(student.id);
  }

  return { preview, remove };
}

export type AccountDeletionService = ReturnType<
  typeof createAccountDeletionService
>;
