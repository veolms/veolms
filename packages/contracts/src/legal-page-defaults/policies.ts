import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const policies: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(
      `Refund & Cancellation Policy | ${plain}`,
      "Refund & Cancellation Policy",
    ),
    description: `How refunds, cancellations and access to purchased courses work at ${inDescription}.`,
    heading: "Refund & Cancellation Policy",
    effective: "",
    markdown: `This page explains how refunds, cancellations and access work for purchases from ${name}. It belongs to our [Terms of Service](/terms).

## Refunds {#refund-policy #refund-and-cancellation-policy}

Whether a purchase can be refunded depends on the terms shown when you bought it and on the law that applies to it. Nothing on this page limits the rights that law gives you.

To ask for a refund, open **Purchase History**, open the menu of the purchase and choose **Request refund**. If that is not available for your purchase, the menu shows why. If you have a question about it, or think the law gives you a right to a refund, ${writeToUs}. Include your order number.

If a purchase is refunded, you normally lose access to what it included. How long the money takes to arrive depends on how you paid and on your bank or payment provider.

## Cancellations {#cancellation-policy}

You can leave an order unpaid if you change your mind before paying. If you have paid by bank transfer and the payment is not confirmed yet, ${writeToUs}. Include your order number.

After the payment is confirmed, cancelling means asking for a refund as described above.

We may cancel an order, for example if the payment fails, the price was shown wrongly by mistake or we suspect fraud.

## Failed payments {#failed-payments}

If money was taken but the purchase does not appear in your account, first check the order in **Purchase History**. If it stays that way, ${writeToUs}. Include your order number.

## Access to your purchase {#delivery-policy}

Courses are delivered online, and nothing is shipped. A course is added to your account after the payment is confirmed. A bank transfer is checked by a person, so this can take longer.

## If you delete your account {#account-deletion}

Deleting your account ends your access to your courses, also those you paid for, and does not by itself lead to a refund. See the [account deletion page](/delete-account).

## Contact {#contact-us}

For questions about a purchase, ${writeToUs}.`,
  };
};
