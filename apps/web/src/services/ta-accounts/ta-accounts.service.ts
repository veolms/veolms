import type {
  AvatarUploadPresignRequest,
  AvatarUploadPresignResponse,
  CreateTaAccountRequest,
  NoticesSender,
  TaAccountListResponse,
  TaAccountOfMainResponse,
  TaAccountResponse,
  TaActivityResponse,
  TaAdminSignInResponse,
  UpdateNoticesSenderRequest,
  UpdateTaAccountRequest,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";
import {
  resolveAvatarUploadContentType,
  uploadToPresignedAvatarUrl,
} from "../auth/auth.service";

const encode = encodeURIComponent;

export const taAccountsService = {
  list: () => api.get<TaAccountListResponse>("/team/ta-accounts"),

  ofMain: (mainUserId: string) =>
    api.get<TaAccountOfMainResponse>(
      `/team/ta-accounts/by-main/${encode(mainUserId)}`,
    ),

  get: (userId: string) =>
    api.get<TaAccountResponse>(`/team/ta-accounts/${encode(userId)}`),

  create: (payload: CreateTaAccountRequest) =>
    api.post<TaAccountResponse>("/team/ta-accounts", payload),

  update: (userId: string, payload: UpdateTaAccountRequest) =>
    api.patch<TaAccountResponse>(
      `/team/ta-accounts/${encode(userId)}`,
      payload,
    ),

  remove: (userId: string) =>
    api.delete<{ message: string }>(`/team/ta-accounts/${encode(userId)}`),

  /** For a few minutes its sign-in codes go to the asking admin's chats. */
  requestAdminSignIn: (userId: string) =>
    api.post<TaAdminSignInResponse>(
      `/team/ta-accounts/${encode(userId)}/admin-sign-in`,
      {},
    ),

  activity: (userId: string, before?: string) =>
    api.get<TaActivityResponse>(
      `/team/ta-accounts/${encode(userId)}/activity`,
      { params: before ? { before } : {} },
    ),
};

/** The notices chat's name and picture (Chat settings). */
export const noticesSenderService = {
  get: () => api.get<NoticesSender>("/chat/notices-sender"),

  update: (payload: UpdateNoticesSenderRequest) =>
    api.patch<NoticesSender>("/chat/notices-sender", payload),

  /** A new picture, through the same browser-to-storage upload as a profile photo. */
  uploadLogo: async (file: File): Promise<NoticesSender> => {
    const contentType = resolveAvatarUploadContentType(file);
    if (!contentType) {
      throw new Error("Choose a JPEG, PNG, WebP, or GIF image.");
    }
    const payload: AvatarUploadPresignRequest = {
      contentType,
      fileSize: file.size,
    };
    const { uploadId, uploadUrl } = await api.post<AvatarUploadPresignResponse>(
      "/chat/notices-sender/avatar/presign",
      payload,
    );
    await uploadToPresignedAvatarUrl(uploadUrl, file, contentType);
    return await api.post<NoticesSender>(
      "/chat/notices-sender/avatar/complete",
      { ...payload, uploadId },
    );
  },
};
