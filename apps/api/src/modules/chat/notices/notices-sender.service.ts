import type {
  AcademyBrandResponse,
  AvatarUploadCompleteRequest,
  AvatarUploadPresignRequest,
  NoticesSender,
  UpdateNoticesSenderRequest,
} from "@veolms/contracts";
import {
  SYSTEM_NOTICES_USER_ID,
  type DatabaseExecutor,
} from "@veolms/database";

import { AppError } from "../../../lib/errors.ts";
import * as repository from "./notices.repository.ts";
import type { ChatNotices } from "./notices.service.ts";

/** The avatar upload steps of the auth service, for the sender's picture. */
interface AvatarUploads {
  presignAvatarUpload(
    userId: string,
    input: AvatarUploadPresignRequest,
  ): Promise<unknown>;
  completeAvatarUpload(
    userId: string,
    input: AvatarUploadCompleteRequest,
  ): Promise<unknown>;
}

/**
 * The name and picture the notices chat shows ("ProCodrr" and its logo by
 * default): an admin may change them (Chat settings). They are the notices
 * sender's own user row, so every chat, push and message shows them.
 */
export function createNoticesSenderService({
  database,
  notices,
  avatars,
  getAcademyBrand,
}: {
  database: DatabaseExecutor;
  notices: ChatNotices;
  avatars: AvatarUploads;
  getAcademyBrand: () => Promise<AcademyBrandResponse>;
}) {
  async function read(): Promise<NoticesSender> {
    const [row, brand] = await Promise.all([
      repository.findSenderProfile(database),
      getAcademyBrand(),
    ]);
    if (!row) {
      throw new AppError(
        404,
        "NOTICES_SENDER_MISSING",
        "The notices chat is not set up. Run the database migrations.",
      );
    }
    return {
      name: row.display_name,
      avatarUrl: row.avatar_data_url,
      academyName: brand.name,
      academyLogoUrl: brand.logoUrl ?? null,
    };
  }

  async function setProfile(changes: {
    display_name?: string;
    avatar_data_url?: string | null;
  }) {
    await repository.setSenderProfile(database, changes);
    await notices.notifySenderChanged();
  }

  return {
    read,

    async update(input: UpdateNoticesSenderRequest): Promise<NoticesSender> {
      const brand = input.useAcademyLogo ? await getAcademyBrand() : null;
      await setProfile({
        ...(input.name ? { display_name: input.name } : {}),
        ...(brand ? { avatar_data_url: brand.logoUrl ?? null } : {}),
      });
      return await read();
    },

    presignAvatar(input: AvatarUploadPresignRequest) {
      return avatars.presignAvatarUpload(SYSTEM_NOTICES_USER_ID, input);
    },

    async completeAvatar(
      input: AvatarUploadCompleteRequest,
    ): Promise<NoticesSender> {
      await avatars.completeAvatarUpload(SYSTEM_NOTICES_USER_ID, input);
      await notices.notifySenderChanged();
      return await read();
    },
  };
}

export type NoticesSenderService = ReturnType<
  typeof createNoticesSenderService
>;
