import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const deleteAccount: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`Delete Your Account | ${plain}`, "Delete Your Account"),
    description: `How to ask ${inDescription} to delete your account and personal information.`,
    heading: "Delete your account",
    effective: "",
    markdown: `You can ask ${name} to delete your account and the personal information linked to it. Our team handles each request.

## How to ask {#how-to-request-deletion}

To have your account deleted, ${writeToUs}. Say that you want your account deleted, and give the email address or phone number you sign in with.

We may need to check that the request comes from you. Writing from the address of your account makes this easier.

## Before you ask {#before-you-ask}

- Deleting your account ends your access to all your courses, also those you paid for. It does not by itself lead to a refund: see our [Refund & Cancellation Policy](/policies#refund-policy).
- Save what you want to keep first, such as certificates and invoices.
- A deleted account may not be possible to restore.

## What is deleted {#what-is-deleted}

Your request covers the personal information linked to your account, such as your profile, contact details, sign-in sessions, learning progress, notes and settings.

## What may stay {#what-is-kept-and-for-how-long #public-comments}

- **Purchase records**, such as orders and invoices, where the law requires them to be kept.
- **What you posted where others take part**, such as comments and replies. Tell us if you want these removed too.
- **Records needed for safety or legal reasons**, for example about fraud or misuse.

If you want to know what applies to you, ask us in your request.

## Questions {#questions}

Our [Privacy Policy](/privacy) explains how we handle your information. For questions about deletion, ${writeToUs}.`,
  };
};
