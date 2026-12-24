import {
  MARKETING_LIST_PEOPLE_MAX,
  type AddMarketingListPeopleRequest,
  type CheckMarketingPeopleRequest,
  type CheckMarketingPeopleResponse,
  type CreateMarketingListRequest,
  type MarketingList,
  type MarketingListPeopleResponse,
  type MarketingListsQuery,
  type MarketingListsResponse,
  type MarketingPersonInput,
  type MarketingRowNote,
} from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { isCursorUuid } from "../../lib/keyset.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import { addListConsents } from "../whatsapp/index.ts";
import { checkRows } from "./marketing-list-rows.ts";
import * as repository from "./marketing-lists.repository.ts";

const present = (row: repository.ListRow): MarketingList => ({
  id: row.id,
  name: row.name,
  source: row.source,
  people: Number(row.people),
  withEmail: Number(row.with_email),
  withPhone: Number(row.with_phone),
  createdAt: row.created_at.toISOString(),
});

const notFound = () =>
  new AppError(404, "NOT_FOUND", "This list was not found.");

/** People from outside, in lists that email and WhatsApp campaigns share. */
export function createMarketingListsService(database: Kysely<Database>) {
  async function get(
    id: string,
    executor: DatabaseExecutor = database,
  ): Promise<MarketingList> {
    const row = await repository.findList(executor, id);
    if (!row) throw notFound();
    return present(row);
  }

  async function addTo(
    transaction: DatabaseExecutor,
    listId: string,
    rows: readonly MarketingPersonInput[],
    dialCode: string,
    known: readonly string[],
  ) {
    const people = checkRows(rows, dialCode, known).flatMap(
      ({ person }) => person ?? [],
    );
    if (!people.length) {
      throw new AppError(
        409,
        "MARKETING_LIST_NOBODY",
        "There is nobody new to add.",
      );
    }
    await repository.insertPeople(transaction, listId, people);
    await addListConsents(
      transaction,
      people.flatMap((person) => person.phoneNo ?? []),
      new Date(),
    );
    return people.length;
  }

  return {
    async list(query: MarketingListsQuery): Promise<MarketingListsResponse> {
      const rows = await repository.listLists(
        database,
        query,
        decodeCursor(query.cursor),
      );
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        lists: page.map(present),
        nextCursor:
          rows.length > query.limit && last
            ? encodeCursor(last.created_at, last.id)
            : null,
      };
    },

    get,

    /** What would become of these rows; saves nothing. */
    async check(
      input: CheckMarketingPeopleRequest,
    ): Promise<CheckMarketingPeopleResponse> {
      const rows = checkRows(input.people, input.dialCode);
      const people = rows.flatMap(({ person }) => person ?? []);
      const facts = new Map(
        (people.length
          ? await repository.knownContacts(database, people)
          : []
        ).map((fact) => [fact.index, fact]),
      );
      return {
        ready: people.length,
        withEmail: people.filter((person) => person.email).length,
        withPhone: people.filter((person) => person.phoneNo).length,
        rows: rows.flatMap(({ index, person, notes }) => {
          const fact = facts.get(index);
          const all: MarketingRowNote[] = [
            ...notes,
            ...(fact?.student ? (["student"] as const) : []),
            ...(fact?.unsubscribed ? (["unsubscribed"] as const) : []),
            ...(fact?.bounced ? (["bounced"] as const) : []),
            ...(fact?.stopped ? (["stopped"] as const) : []),
          ];
          return all.length
            ? [{ index, ready: person !== null, notes: all }]
            : [];
        }),
      };
    },

    async create(
      input: CreateMarketingListRequest,
      userId: string | null,
    ): Promise<MarketingList> {
      return await database.transaction().execute(async (transaction) => {
        const id = await repository.insertList(transaction, {
          name: input.name,
          source: input.source,
          confirmedBy: userId,
        });
        await addTo(transaction, id, input.people, input.dialCode, []);
        return await get(id, transaction);
      });
    },

    async addPeople(
      id: string,
      input: AddMarketingListPeopleRequest,
      userId: string | null,
    ): Promise<MarketingList> {
      return await database.transaction().execute(async (transaction) => {
        if (!(await repository.lockList(transaction, id))) throw notFound();
        const known = await repository.listContacts(transaction, id);
        await addTo(transaction, id, input.people, input.dialCode, known);
        const list = await get(id, transaction);
        if (list.people > MARKETING_LIST_PEOPLE_MAX) {
          throw new AppError(
            409,
            "MARKETING_LIST_FULL",
            "A list can have up to 10,000 people. Start another list.",
          );
        }
        await repository.noteConsent(transaction, id, userId);
        return list;
      });
    },

    async rename(id: string, name: string): Promise<MarketingList> {
      await repository.renameList(database, id, name);
      return await get(id);
    },

    async remove(id: string): Promise<void> {
      if (!(await repository.deleteList(database, id))) throw notFound();
    },

    async people(
      id: string,
      query: MarketingListsQuery,
    ): Promise<MarketingListPeopleResponse> {
      await get(id);
      const rows = await repository.listPeople(
        database,
        id,
        query,
        isCursorUuid(query.cursor) ? query.cursor : null,
      );
      const page = rows.slice(0, query.limit);
      return {
        people: page.map((row) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          phoneNo: row.phone_no,
        })),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    },

    async removePerson(id: string, personId: string): Promise<void> {
      if (!(await repository.deletePerson(database, id, personId))) {
        throw new AppError(404, "NOT_FOUND", "This person was not found.");
      }
    },
  };
}
