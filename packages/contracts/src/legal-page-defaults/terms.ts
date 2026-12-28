import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const terms: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`Terms of Service | ${plain}`, "Terms of Service"),
    description: `The terms for using ${inDescription}: accounts, courses, purchases and discussions.`,
    heading: "Terms of Service",
    effective: "",
    markdown: `These terms are an agreement between you and ${name}. They apply whenever you use this website, its courses and any app that shows them.

## What these terms cover {#who-we-are-and-what-these-terms-cover}

In these terms, “we” and “us” mean ${name}, and the **“Services”** are this website, the courses and learning materials on it, its discussions and messages, and the accounts that go with them.

By creating an account, making a purchase or otherwise using the Services, you agree to these terms. Our [Privacy Policy](/privacy) explains how we handle your information. If you do not agree, do not use the Services.

## Who may use the Services {#who-may-use-the-services}

You must be able to agree to these terms under the law where you live. If you are too young to do so, a parent or guardian must agree to them for you and make any purchase.

## Your account {#your-account}

Give accurate information, keep your email address and phone number up to date, and keep your devices and sign-in codes safe. An account is for one person: do not share it or let others use your course access. You are responsible for what is done through your account.

If you think someone else has used your account, sign out your other devices in your settings and ${writeToUs}.

## Courses, purchases and access {#courses-purchases-and-access}

Some courses are free and some are paid. The price, what is included and how long you have access are shown on the course or checkout page. What was shown there when you paid applies to your purchase.

A purchase gives you personal access to the course for the period shown. It does not transfer ownership of the course, and you may not resell it or pass it on. If you pay through a payment provider, its own terms apply to the payment.

Refunds and cancellations are described in our [Refund & Cancellation Policy](/policies).

## Acceptable use {#acceptable-use}

You may use the Services for lawful personal learning. You must not:

- share your account or sign-in codes;
- copy, record, republish, sell or distribute course materials, or download them other than through a feature we provide for it;
- collect content or data from the Services with automated tools;
- get around access controls, video protection or other security measures;
- upload harmful software, disrupt the Services or try to enter accounts or systems without permission;
- pretend to be someone else;
- harass or harm others, break the law or infringe someone’s rights.

## What you post {#discussions-and-content-you-post}

You keep ownership of what you post, such as questions, replies, messages and files. You allow us to store it, show it to the people it is meant for and moderate it, as far as needed to run the Services.

You are responsible for what you post. Our [Community Guidelines](/community-guidelines) say what is allowed. We may remove content or restrict accounts that break the rules.

## Our content {#content-and-intellectual-property}

The Services and course materials belong to ${name} or to those who licensed them to us, and are protected by copyright and other laws. Using or buying a course does not transfer any of those rights to you.

## Services of others {#third-party-services}

Parts of the Services, such as sign-in, payments, messages, hosting and video, may be run by other companies, and pages may link to other websites. Their own terms apply to what they provide.

## Availability and changes {#availability-and-changes-to-the-services}

The Services may be interrupted by maintenance, technical problems or events we do not control. We may add, change or remove parts of the Services or of a course.

## No guarantees, and liability {#disclaimers-and-limitation-of-liability}

Courses are educational material. We do not guarantee a job, an exam result, an income or any other outcome. As far as the law allows, the Services are provided as they are, without warranties, and we are not liable for indirect loss that comes from using them.

Nothing in these terms limits a right or remedy that the law does not allow to be limited, including your rights as a consumer.

## Ending your use {#suspension-termination-and-deleting-your-account}

You may stop using the Services at any time, and you may ask us to delete your account as described on the [account deletion page](/delete-account).

We may suspend or end your access if you seriously or repeatedly break these terms, if your use puts others or the Services at risk, or if the law requires it.

## Law and disputes {#governing-law-and-disputes}

The law that applies to our agreement with you decides any dispute about these terms, including the consumer protection law that protects you where you live. Please contact us first, so that we can try to solve the problem together.

## Changes to these terms {#changes-to-these-terms}

We may change these terms. The current version is always on this page.

## Contact {#contact}

For questions about these terms or your account, ${writeToUs}.`,
  };
};
