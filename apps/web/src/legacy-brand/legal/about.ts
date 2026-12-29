import type { LegalPageContent } from "@veolms/contracts";

export default {
  title: "About ProCodrr",
  description:
    "Learn what ProCodrr offers and how Google sign-in is used to access learner accounts.",
  heading: "About ProCodrr",
  effective: "",
  markdown: `ProCodrr is an online programming education platform offering practical courses and learning resources for software developers.

## What ProCodrr offers {#what-procodrr-offers}

Learners can study JavaScript, Node.js, RegEx, Next.js, and other software development topics through in-depth video courses, guided practice, and projects. A ProCodrr learner account provides access to course enrollments and materials.

## Why ProCodrr uses Google sign-in {#why-procodrr-uses-google-sign-in}

Learners can sign in at [procodrr.com](https://procodrr.com). Google sign-in verifies a learner’s identity and provides the basic Google account information needed to create or access a ProCodrr learner account.

ProCodrr does not request access to a learner’s YouTube account or other Google services as part of this sign-in. Read the [Privacy Policy](/privacy) for details about information handled during sign-in and course use.`,
} satisfies LegalPageContent;
