import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const about: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, title } = fillAcademy(academy);
  return {
    title: title(`About ${plain}`, "About Us"),
    description: `Learn what ${inDescription} offers and how Google sign-in is used to access learner accounts.`,
    heading: title(`About ${plain}`, "About Us"),
    effective: "",
    markdown: `${name} is an online education platform offering practical courses and learning resources.

## What ${plain} offers {#what-we-offer}

Learners can study through in-depth video courses, guided practice, and projects. A ${name} learner account provides access to course enrollments and materials.

## Why ${plain} uses Google sign-in {#why-we-use-google-sign-in}

Learners can sign in on this website. If you choose Google sign-in, where we offer it, it verifies a learner’s identity and provides the basic Google account information needed to create or access a ${name} learner account.

${name} does not request access to a learner’s YouTube account or other Google services as part of this sign-in. Read the [Privacy Policy](/privacy) for details about information handled during sign-in and course use.`,
  };
};
