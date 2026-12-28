import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const privacy: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`Privacy Policy | ${plain}`, "Privacy Policy"),
    description: `What information ${inDescription} collects, why, and the choices you have.`,
    heading: "Privacy Policy",
    effective: "",
    markdown: `This policy explains what information ${name} handles when you use this website and its courses, and the choices you have.

## What this policy covers {#scope}

In this policy, “we” and “us” mean ${name}, and the **“Services”** are this website, its courses and discussions, and any app that shows them. We are responsible for the information described here.

## Information we collect {#collect}

What we hold depends on which parts of the Services you use.

### Information you give us

- **Account:** your name, username, email address, and a profile photo if you add one. If you give a phone number, we store it too.
- **Sign-in codes:** if you sign in or confirm an address with a one-time code, we send it to your email address or phone number and keep a record that it was sent.
- **Extra security:** if you turn on two-step verification, we store what is needed to check it, such as the public part of a passkey.
- **Purchases:** if you order a course, the items, amount, currency and payment status, and the billing details you enter. Where a payment provider takes the payment, you give your card or bank login details to it and not to us. If you pay by bank transfer, we store the details you send us as proof of payment.
- **What you write and upload:** for example questions, replies, reviews, chat messages, notes, answers to quizzes and exercises, and files.
- **Messages to us:** what you send through Help and feedback or by email.

### Information created when you use the Services

- **Learning:** the courses you have, the lessons you open and complete, your position in videos, results, certificates and settings.
- **Sign-ins:** the date, the IP address and a description of the browser or device of each session. You can see your sessions in your settings.
- **Technical records:** requests to our servers, including IP addresses and errors, used to run and protect the Services.
- **Notifications:** which notifications and messages we sent you. If you allow push notifications, we store the address your browser or device gives us for them.

### Cookies and storage in your browser

We use cookies and your browser’s storage to keep you signed in, to protect sign-in and to remember your settings. If you arrive through one of our links or messages, a cookie with a random number may remember that visit, and another may remember an offer that came with it.

If we use a service that measures visits, it may also receive the pages you open and technical details of your browser.

## If you sign in with Google or another provider {#google}

If you choose to sign in with Google or another provider we offer, it sends us basic profile information: your name, email address, profile picture and an identifier for your account there. We use it to create or find your account, sign you in and show your profile. We do not receive your password, and this sign-in does not give us access to your email, files or contacts there.

You can remove the connection in your account with that provider.

## Why we use your information {#use}

- to provide the Services: your account, courses, progress, discussions and certificates;
- to process purchases, invoices and refunds;
- to send you messages about your account, purchases and activity, and answer your questions;
- to send you news and offers where that is allowed, which you can turn off;
- to prevent misuse, such as fraud, account sharing and copying of courses. Videos may carry a mark that shows which account they were played with;
- to understand what works and improve the Services;
- to meet legal duties, such as keeping accounting records.

## Who can see your information {#share}

**Other people on the Services:** your name, username and profile photo are shown with what you post, to those who can open that course, discussion or chat, and on your public profile. Your email address is shown on your public profile only if you choose that. Reviews and comments may also be shown on public pages.

**Our team:** instructors, moderators and administrators see what they need for their work, such as your progress in a course or your messages to us.

**Companies that help us:** we use other companies to run the Services. Depending on what you use, they may include providers of hosting and file storage, video, email, text and WhatsApp messages, payments, sign-in, push notifications, profile pictures and live classes. They receive what they need for that task, and may process it in other countries.

**AI features:** if you use a feature that relies on artificial intelligence, such as an assistant or automatic marking of an answer, what you write there and what is needed to answer it may be sent to the company that provides it.

**Legal reasons:** we may share information where the law requires it, or where needed to protect people, prevent fraud or defend our rights.

## How long information is kept {#retention}

We keep information for as long as it is needed for the purposes above. Some of it must be kept longer, for example purchase records that accounting or tax law requires.

## Deleting your account {#delete}

You can ask us to delete your account and the information linked to it. The [account deletion page](/delete-account) explains how, and what may have to stay.

## Your choices and rights {#rights}

- **See and correct:** you can view and change your profile in your settings.
- **Sessions:** you can sign out your other devices in your settings.
- **Notifications:** you can choose which ones you get in your settings. Marketing emails have a link to stop them.
- **Cookies:** you can block or delete cookies in your browser. Without the sign-in cookie you cannot stay signed in.
- **Other requests:** the law where you live may give you more rights, such as getting a copy of your information, having it deleted, objecting to its use or complaining to a data protection authority. To use them, ${writeToUs}. We may need to check that the request comes from you.

## Security {#security}

We take steps to protect your information, but no online service can promise complete security. If you think someone else has used your account, sign out your other devices in your settings and tell us.

## Children {#children}

If you are too young to agree to the use of your information under the law where you live, use the Services only with the permission of a parent or guardian. If you think a child has given us information without that permission, please tell us.

## Other websites {#third-party}

The Services may link to other websites and communities. This policy does not cover what they do with your information.

## Changes to this policy {#changes}

We may change this policy. The current version is always on this page.

## Contact {#contact}

For questions or requests about your information, ${writeToUs}.`,
  };
};
