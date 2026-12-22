import crypto from "node:crypto";

import type {
  AcademyRequest,
  CreatorRegisterRequest,
  SetupGoogleStartRequest,
  SetupStorageRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { S3StorageService } from "@veolms/storage";
import type { Kysely } from "kysely";
import { z } from "zod";

import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import { secureCompare } from "../../../lib/secure-compare.ts";
import type { CreateUserInput } from "../authentication/authentication.types.ts";
import * as academyRepository from "./setup.repository.ts";
import { forgetAcademy, getAcademyRow } from "./academy-cache.ts";
import {
  storageSetOnServer,
  testAndSaveSetupStorage,
} from "./setup-storage.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { SessionService } from "../session/session.service.ts";
import { normalizePhoneIdentifier } from "../shared/auth.utils.ts";
import type { SessionLocation } from "../shared/request-location.ts";

const setupSessionSchema = z.object({ exp: z.number() });

const GOOGLE_STATE_TTL_MS = 15 * 60_000;

/** `w`: the sign-in was started on the setup page, which carries on after it. */
const googleStateSchema = setupSessionSchema.extend({
  w: z.boolean().optional(),
});

const ID_UP_FOR_MS = 60_000;
const ID_DOWN_FOR_MS = 15_000;
let idProbe: { until: number; result: Promise<boolean> } | null = null;

/** Whether the VeoLMS sign-in service answers; concurrent callers share one ask. */
function isIdServiceUp(): Promise<boolean> {
  const base = config.VEOLMS_ID_URL;
  if (!base) return Promise.resolve(false);
  if (idProbe && Date.now() < idProbe.until) return idProbe.result;
  const entry = {
    until: Number.POSITIVE_INFINITY,
    result: fetch(new URL("/v1/self-host/status", base), {
      signal: AbortSignal.timeout(2_000),
    }).then(
      (response) => response.status === 200,
      () => false,
    ),
  };
  idProbe = entry;
  void entry.result.then((up) => {
    entry.until = Date.now() + (up ? ID_UP_FOR_MS : ID_DOWN_FOR_MS);
  });
  return entry.result;
}

/** What the VeoLMS sign-in service says about the Google account. */
const googleIdentitySchema = z.object({
  email: z.email(),
  name: z.string().optional(),
  emailVerified: z.literal(true),
});

/**
 * A normalised international number: "+", country code, subscriber number,
 * 8 to 15 digits in total. This is the form sign-in looks numbers up by, so
 * a number stored any other way could never be matched or confirmed.
 */
const SETUP_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/u;

export interface SetupServiceOptions {
  database: Kysely<Database>;
  authService: AuthService;
  sessionService: SessionService;
  storageService?: S3StorageService;
}

export function createSetupService({
  database,
  authService,
  sessionService,
  storageService,
}: SetupServiceOptions) {
  function isValidSetupToken(submitted: string): boolean {
    // An empty configured token would match an empty submission.
    if (!config.SETUP_TOKEN || !submitted) return false;
    return secureCompare(submitted, config.SETUP_TOKEN);
  }

  async function assertSetupOpen(): Promise<void> {
    const academy = await academyRepository.findAcademy(database);

    if (academy?.setup_completed) {
      throw new AppError(
        403,
        "SETUP_ALREADY_COMPLETED",
        "The platform setup has already been finalized and locked.",
      );
    }
  }

  async function getAcademy() {
    return await getAcademyRow(database);
  }

  function assertValidSetupSession(
    signedCookie: { valid: boolean; value?: string | null } | undefined,
  ): void {
    if (!signedCookie) {
      throw new AppError(
        401,
        "SETUP_TOKEN_REQUIRED",
        "A valid setup session is required for this action.",
      );
    }

    if (!signedCookie.valid || !signedCookie.value) {
      throw new AppError(
        401,
        "SETUP_TOKEN_REQUIRED",
        "Setup session is invalid. Please re-verify the setup token.",
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(signedCookie.value);
    } catch {
      throw new AppError(
        401,
        "SETUP_TOKEN_REQUIRED",
        "Setup session is invalid. Please re-verify the setup token.",
      );
    }

    const parsed = setupSessionSchema.safeParse(payload);
    if (!parsed.success || parsed.data.exp < Date.now()) {
      throw new AppError(
        401,
        "SETUP_TOKEN_REQUIRED",
        "Setup session is missing or expired. Please re-verify the setup token.",
      );
    }
  }

  function hasSetupSession(
    signedCookie: Parameters<typeof assertValidSetupSession>[0],
  ): boolean {
    try {
      assertValidSetupSession(signedCookie);
      return true;
    } catch {
      return false;
    }
  }

  async function verifySetupToken(token: string): Promise<void> {
    await assertSetupOpen();

    if (!isValidSetupToken(token)) {
      throw new AppError(
        401,
        "INVALID_SETUP_TOKEN",
        "The setup token provided is incorrect.",
      );
    }
  }

  async function registerCreator(
    input: CreatorRegisterRequest,
    request: {
      ip: string;
      userAgent: string | null;
      location?: SessionLocation | null;
    },
  ) {
    await assertSetupOpen();

    if (await authService.countUsers()) {
      throw new AppError(
        403,
        "ADMIN_EXISTS",
        "LMS platform has already been initialized. Administrator account exists.",
      );
    }

    // Stored in the same form sign-in and profile verification use, so the
    // number the administrator later confirms is this one. It stays
    // unconfirmed here and cannot be used to sign in until it is.
    const phoneNo = input.phoneNo
      ? normalizePhoneIdentifier(input.phoneNo)
      : null;
    if (phoneNo && !SETUP_PHONE_PATTERN.test(phoneNo)) {
      throw new AppError(
        400,
        "INVALID_PHONE_NUMBER",
        "Enter a valid mobile number including its country code.",
      );
    }

    const username = await authService.generateUniqueUsername(
      input.email.split("@")[0] || "admin",
    );

    const createInput: CreateUserInput = {
      email: input.email,
      phoneNo,
      username,
      displayName: input.name,
      emailVerified: true,
      phoneVerified: false,
      allowBootstrapAdmin: true,
    };
    const userId = await authService.createUser(createInput);
    const user = await authService.requireUser(userId);
    const session = await sessionService.establishSession(user, request);

    return { user: { ...user, roles: session.roles }, session };
  }

  async function configureAcademy(input: AcademyRequest) {
    await assertSetupOpen();

    const existing = await academyRepository.findAcademy(database);
    const academyId = existing?.id || crypto.randomUUID();
    const name = input.name?.trim() || config.ACADEMY_NAME;

    await academyRepository.upsertAcademy(database, {
      id: academyId,
      name,
      logoUrl: input.logoUrl || null,
      customDomain: input.customDomain || null,
      exists: Boolean(existing),
    });
    forgetAcademy();

    return {
      id: academyId,
      name,
      logoUrl: input.logoUrl || null,
      customDomain: input.customDomain || null,
      setupCompleted: false,
    };
  }

  async function finalizeSetup(): Promise<void> {
    await assertSetupOpen();

    const academy = await academyRepository.findAcademy(database);
    if (!academy) {
      throw new AppError(
        400,
        "ACADEMY_NOT_CONFIGURED",
        "Configure academy details first.",
      );
    }

    if (!(await authService.countUsers())) {
      throw new AppError(
        400,
        "ADMIN_NOT_REGISTERED",
        "Register the administrator account before finalizing setup.",
      );
    }

    await academyRepository.markSetupCompleted(database, academy.id);
    forgetAcademy();
  }

  // Sign in with Google through the VeoLMS sign-in service ----------------
  // The installer asks for a link; the browser signs in with Google at the
  // VeoLMS service, which sends it back here with a one-time ticket. The ticket
  // is checked with the service from this server, so the browser can't forge it.
  function signGoogleState(fromSetupPage: boolean): string {
    const body = Buffer.from(
      JSON.stringify({
        exp: Date.now() + GOOGLE_STATE_TTL_MS,
        n: crypto.randomBytes(12).toString("hex"),
        ...(fromSetupPage ? { w: true } : {}),
      }),
    ).toString("base64url");
    const mac = crypto
      .createHmac("sha256", config.SETUP_TOKEN)
      .update(body)
      .digest("base64url");
    return `${body}.${mac}`;
  }

  /** Returns whether the setup page started this sign-in. */
  function assertValidGoogleState(state: string): boolean {
    const [body = "", mac = ""] = state.split(".");
    const expected = crypto
      .createHmac("sha256", config.SETUP_TOKEN)
      .update(body)
      .digest("base64url");
    let exp = 0;
    let fromSetupPage = false;
    try {
      const parsed = googleStateSchema.safeParse(
        JSON.parse(Buffer.from(body, "base64url").toString()),
      );
      if (parsed.success) {
        exp = parsed.data.exp;
        fromSetupPage = parsed.data.w ?? false;
      }
    } catch {
      // Not a state we made: exp stays 0 and it is refused below.
    }
    if (!mac || !secureCompare(mac, expected) || exp < Date.now()) {
      throw new AppError(
        401,
        "GOOGLE_SETUP_STATE_INVALID",
        "This sign-in link has expired. Run the setup again to get a new one.",
      );
    }
    return fromSetupPage;
  }

  function requireIdService(): string {
    if (!config.VEOLMS_ID_URL) {
      throw new AppError(
        503,
        "GOOGLE_SETUP_UNAVAILABLE",
        "Sign in with Google is not available on this server.",
      );
    }
    return config.VEOLMS_ID_URL;
  }

  async function startGoogleSetup(
    { token, academyName }: SetupGoogleStartRequest,
    unlocked: boolean,
  ): Promise<{ url: string }> {
    if (unlocked) await assertSetupOpen();
    else await verifySetupToken(token ?? "");
    const idService = requireIdService();
    if (academyName) await configureAcademy({ name: academyName });
    const url = new URL("/v1/self-host/google", idService);
    url.searchParams.set(
      "return",
      new URL("/v1/auth/setup/google/callback", config.WEB_URL).toString(),
    );
    url.searchParams.set("state", signGoogleState(Boolean(academyName)));
    return { url: url.toString() };
  }

  async function completeGoogleSetup(
    input: { state: string; ticket: string },
    request: {
      ip: string;
      userAgent: string | null;
      location?: SessionLocation | null;
    },
  ) {
    await assertSetupOpen();
    const fromSetupPage = assertValidGoogleState(input.state);
    const idService = requireIdService();

    const response = await fetch(new URL("/v1/self-host/verify", idService), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: input.ticket,
        state: input.state,
        domain: new URL(config.WEB_URL).host,
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const identity = googleIdentitySchema.safeParse(
      response?.ok ? await response.json().catch(() => null) : null,
    );
    if (!identity.success) {
      throw new AppError(
        401,
        "GOOGLE_SETUP_REJECTED",
        "Google sign-in could not be confirmed. Run the setup again.",
      );
    }

    const email = identity.data.email.toLowerCase();
    const result = await registerCreator(
      {
        name: identity.data.name?.trim() || email.split("@")[0] || "Admin",
        email,
      },
      request,
    );
    // The setup page saved the name already and finishes after storage.
    if (!fromSetupPage) {
      await configureAcademy({});
      await finalizeSetup();
    }
    return { ...result, fromSetupPage };
  }

  async function getSetupStatus(unlocked: boolean) {
    const academy = await academyRepository.findAcademy(database);
    const setupCompleted = Boolean(academy?.setup_completed);
    const status = {
      setupCompleted,
      unlocked,
      adminCreated: true,
      academyName: academy?.name?.trim() || config.ACADEMY_NAME,
      idServiceAvailable: false,
      storageConfigured: Boolean(
        config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY,
      ),
    };
    // A finished academy: nothing more to ask, here or outside.
    if (setupCompleted) return status;

    const [users, idServiceAvailable] = await Promise.all([
      authService.countUsers(),
      isIdServiceUp(),
    ]);
    return { ...status, adminCreated: users > 0, idServiceAvailable };
  }

  async function configureStorage(
    input: SetupStorageRequest,
    logger: Parameters<typeof testAndSaveSetupStorage>[3],
  ) {
    await assertSetupOpen();
    // A site with a guessable setup key must never be pointed elsewhere.
    if (storageSetOnServer) {
      throw new AppError(
        409,
        "STORAGE_SET_ON_SERVER",
        "Storage is already set in this server's settings file.",
      );
    }
    await testAndSaveSetupStorage(database, storageService, input, logger);
    return {
      message: "Storage connected and verified.",
      provider: input.provider,
      bucket: input.bucket.trim(),
    };
  }

  return {
    getAcademy,
    getSetupStatus,
    assertSetupOpen,
    assertValidSetupSession,
    hasSetupSession,
    verifySetupToken,
    registerCreator,
    configureAcademy,
    configureStorage,
    finalizeSetup,
    startGoogleSetup,
    completeGoogleSetup,
  };
}

export type SetupService = ReturnType<typeof createSetupService>;
