/** Makes typed or imported rows ready to save, and says what is wrong. */
import type { MarketingPersonInput, MarketingRowNote } from "@veolms/contracts";
import { z } from "zod";

import { normalizePhoneIdentifier } from "../auth/shared/auth.utils.ts";

export interface CleanPerson {
  /** Its place in what was sent. */
  index: number;
  name: string;
  email: string | null;
  phoneNo: string | null;
}

export interface CheckedRow {
  index: number;
  /** Null: nothing to add. */
  person: CleanPerson | null;
  notes: MarketingRowNote[];
}

const emailSchema = z.email();

function cleanPhone(value: string, dialCode: string): string | null {
  // Letters mean it is no number, or one a spreadsheet has shortened.
  if (!/^[\d\s()+.-]+$/u.test(value)) return null;
  const digits = value.replace(/\D/gu, "");
  let phoneNo: string;
  if (value.startsWith("+")) phoneNo = `+${digits}`;
  else if (digits.startsWith("00")) phoneNo = `+${digits.slice(2)}`;
  else if (dialCode === "91") phoneNo = normalizePhoneIdentifier(value);
  else {
    const national = digits.replace(/^0+/u, "");
    phoneNo =
      national.length > 10 && national.startsWith(dialCode)
        ? `+${national}`
        : `+${dialCode}${national}`;
  }
  if (!/^\+[1-9]\d{7,14}$/u.test(phoneNo)) return null;
  return phoneNo.startsWith("+91") && !/^\+91[6-9]\d{9}$/u.test(phoneNo)
    ? null
    : phoneNo;
}

/**
 * Checks every row. An address or number counts once, whether it is twice in
 * the rows or `known` already (in the list they go to).
 */
export function checkRows(
  rows: readonly MarketingPersonInput[],
  dialCode: string,
  known: Iterable<string> = [],
): CheckedRow[] {
  const seen = new Set(known);
  return rows.map((row, index) => {
    const notes: MarketingRowNote[] = [];
    const typedEmail = row.email.trim().toLowerCase();
    const typedPhone = row.phone.trim();
    let email = emailSchema.safeParse(typedEmail).success ? typedEmail : null;
    let phoneNo = cleanPhone(typedPhone, dialCode);
    if (typedEmail && !email) notes.push("bad_email");
    if (typedPhone && !phoneNo) notes.push("bad_phone");
    if (!email && !phoneNo) {
      if (!notes.length) notes.push("no_contact");
      return { index, person: null, notes };
    }
    if (email && seen.has(email)) email = null;
    if (phoneNo && seen.has(phoneNo)) phoneNo = null;
    if (!email && !phoneNo) {
      return { index, person: null, notes: [...notes, "duplicate"] };
    }
    if (email) seen.add(email);
    if (phoneNo) seen.add(phoneNo);
    return {
      index,
      person: { index, name: row.name.trim(), email, phoneNo },
      notes,
    };
  });
}
