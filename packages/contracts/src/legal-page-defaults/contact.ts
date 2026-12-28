import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const contact: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`Contact ${plain}`, "Contact Us"),
    description: `How to reach ${inDescription} about courses, your account, purchases or privacy.`,
    heading: title(`Contact ${plain}`, "Contact Us"),
    effective: "",
    markdown: `You can contact ${name} about courses, your account, purchases or your personal information.

## Write to us {#email}

To reach us, ${writeToUs}.

## What to include {#what-to-include}

- **Your account:** the email address or phone number you sign in with. Never send a sign-in code.
- **A purchase:** the order number from your Purchase History.
- **A problem on the website:** the page it happened on and what you saw.

## Other pages that may help {#more-help}

- [Refund & Cancellation Policy](/policies)
- [Privacy Policy](/privacy)
- [Delete your account](/delete-account)`,
  };
};
