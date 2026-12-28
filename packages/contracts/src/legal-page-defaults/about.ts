import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const about: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`About ${plain}`, "About Us"),
    description: `What ${inDescription} offers and how to start learning.`,
    heading: title(`About ${plain}`, "About Us"),
    effective: "",
    markdown: `${name} is an online academy. Here you can take courses and learn at your own pace.

## What you can do here {#what-we-offer}

The [course catalogue](/courses) shows the courses on offer. Each course page says what it covers, what is included and what it costs. With an account you can take courses, keep your progress and ask questions.

## Your account {#signing-in}

You sign in with one of the ways shown on the sign-in page. If you choose Google or another provider there, it confirms who you are and sends us your basic profile, so that we can create or open your account. The [Privacy Policy](/privacy) explains how we handle your information.

## Contact {#contact}

If you have a question, ${writeToUs}.`,
  };
};
