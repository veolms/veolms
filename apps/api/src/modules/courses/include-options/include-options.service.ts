import type { Kysely } from "kysely";
import {
  MAX_COURSE_INCLUDE_OPTIONS,
  type CourseIncludeOption,
  type CreateCourseIncludeOptionRequest,
  type UpdateCourseIncludeOptionRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { AppError } from "../../../lib/errors.ts";
import * as optionsRepo from "./include-options.repository.ts";

/**
 * A creator's own "This course includes" options: lines they wrote once
 * and can pick on any course they edit. Picking one copies its words into
 * that course (includes.service.ts), so changing or deleting an option
 * later leaves the courses that use it as they are. Each creator sees and
 * changes only their own.
 */
export interface IncludeOptionsServiceOptions {
  database: Kysely<Database>;
}

export function createIncludeOptionsService({
  database,
}: IncludeOptionsServiceOptions) {
  function formatOption(row: {
    id: string;
    text: string;
    detail: string | null;
    icon: string | null;
    color: string | null;
  }): CourseIncludeOption {
    return {
      id: row.id,
      text: row.text,
      detail: row.detail,
      icon: row.icon,
      color: row.color,
    };
  }

  async function listOptions(ownerId: string) {
    const rows = await optionsRepo.findOptionsByOwner(database, ownerId);
    return rows.map(formatOption);
  }

  async function createOption(
    ownerId: string,
    payload: CreateCourseIncludeOptionRequest,
  ) {
    if (
      (await optionsRepo.countOptionsByOwner(database, ownerId)) >=
      MAX_COURSE_INCLUDE_OPTIONS
    ) {
      throw new AppError(
        400,
        "TOO_MANY_INCLUDE_OPTIONS",
        `You can keep at most ${MAX_COURSE_INCLUDE_OPTIONS} options of your own. Delete one to add another.`,
      );
    }
    const now = new Date();
    const row = {
      id: crypto.randomUUID(),
      owner_id: ownerId,
      text: payload.text,
      detail: payload.detail || null,
      icon: payload.icon ?? null,
      color: payload.color ?? null,
      created_at: now,
      updated_at: now,
    };
    await optionsRepo.insertOption(database, row);
    return formatOption(row);
  }

  async function updateOption(
    ownerId: string,
    optionId: string,
    payload: UpdateCourseIncludeOptionRequest,
  ) {
    const values: Parameters<typeof optionsRepo.updateOption>[3] = {
      updated_at: new Date(),
    };
    if (payload.text !== undefined) values.text = payload.text;
    if (payload.detail !== undefined) values.detail = payload.detail || null;
    if (payload.icon !== undefined) values.icon = payload.icon;
    if (payload.color !== undefined) values.color = payload.color;
    const result = await optionsRepo.updateOption(
      database,
      optionId,
      ownerId,
      values,
    );
    if (Number(result.numUpdatedRows) === 0) throw optionNotFound();
    const row = await optionsRepo.findOptionById(database, optionId, ownerId);
    if (!row) throw optionNotFound();
    return formatOption(row);
  }

  async function deleteOption(ownerId: string, optionId: string) {
    const result = await optionsRepo.deleteOption(database, optionId, ownerId);
    if (Number(result.numDeletedRows) === 0) throw optionNotFound();
    return { success: true };
  }

  return { listOptions, createOption, updateOption, deleteOption };
}

function optionNotFound() {
  return new AppError(
    404,
    "INCLUDE_OPTION_NOT_FOUND",
    "That option was not found.",
  );
}

export type IncludeOptionsService = ReturnType<
  typeof createIncludeOptionsService
>;
