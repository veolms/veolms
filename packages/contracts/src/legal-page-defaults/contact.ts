import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const contact: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, hasEmail, emailUs, title } =
    fillAcademy(academy);
  return {
    title: title(`Contact ${plain}`, "Contact Us"),
    description: `Contact ${inDescription} for course support, purchase questions, or privacy requests.`,
    heading: title(`Contact ${plain}`, "Contact Us"),
    effective: "",
    markdown: `Contact us about courses, your learner account, purchases, or privacy requests.

## ${hasEmail ? "Email" : "Write to us"} {#email}

For support or general questions, ${emailUs}.${hasEmail ? "" : " You need to sign in first."} For account or privacy requests, include the email address associated with your ${name} account.

## Postal address {#postal-address}

If you need our postal address, ask us for it as described above.

## Complaints {#grievance-officer}

To make a complaint, ${emailUs} with “Complaint” in the subject line. We acknowledge complaints within 48 hours and aim to resolve them within 30 days.`,
  };
};
