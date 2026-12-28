import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const policies: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, hasEmail, emailUs, title } =
    fillAcademy(academy);
  return {
    title: title(
      `Refund, Cancellation, Delivery & Contact Policies | ${plain}`,
      "Refund, Cancellation, Delivery & Contact Policies",
    ),
    description: `Refund, cancellation, digital delivery, and contact policies for ${inDescription} courses bought on this website and used on the learning platform.`,
    heading: "Refund, Cancellation, Delivery & Contact Policies",
    effective: "",
    markdown: `These policies apply to courses sold by ${name} on our website and used on the ${name} learning platform and in any app we offer. They form part of our [Terms of Service](/terms).

## Refund Policy {#refund-policy #refund-and-cancellation-policy}

You can get a refund yourself from **Purchase History**: open the menu next to the course and choose **Request refund**. An eligible refund is processed automatically, with no need to contact us. A purchase paid by bank or UPI transfer, and a refund our payment provider cannot complete, stay as a pending request for our team to process. We process pending requests within 7 business days.

Each course is refunded automatically **once per learner**. If you have asked for a refund of the same course before, your request stays pending for our team to review.

A purchase is eligible when both of these are true: it was made within the last **30 days**, and you have watched no more than **10% of the course or 10 hours of it**, whichever is less. For example, you can watch up to 5 hours of a 50-hour course, and up to 10 hours of a 200-hour course.

A **quiz pass** is eligible when it was bought within the last **30 days** and you have attempted no more than **10% of its quizzes**. For example, you can try 1 quiz of a pass with 10 quizzes.

If you bought part of a course and then upgraded to the whole course, the part’s price was taken off the upgrade, so that part cannot be refunded on its own.

If **Request refund** is greyed out, the purchase is not eligible for a refund, and the menu shows why. ${hasEmail ? "Emailing" : "Writing to"} us will not change that.

A refund covers the whole purchase. It is returned to your original payment method through the payment provider you paid with, or by bank transfer if that is how you paid, and normally appears within 5 to 10 business days, depending on your bank. Your access to every course in the refunded purchase ends when the refund is issued.

Refunds are not available after 30 days, where more than 10% of the course or 10 hours of it has been watched, where more than 10% of a quiz pass’s quizzes have been attempted, for part of a course whose price was counted towards an upgrade to the whole course, for purchases made with a promotional or bundle discount where the offer terms say so, or where an account has been terminated for breaching our Terms of Service. Nothing here limits your rights under the consumer protection law that applies.

**Apps:** courses cannot be bought inside any app we offer and we do not use an app store’s billing, so an app store’s refund process does not apply. Refunds are requested from Purchase History as described above.

To cancel an order or a purchase, see the [Cancellation Policy](#cancellation-policy) below.

## Cancellation Policy {#cancellation-policy}

All courses and quiz passes on ${name} are bought with a one-time payment. We do not sell subscriptions and nothing renews automatically, so there is no recurring charge to cancel.

**Cancelling before payment is confirmed.** You can cancel an order at any time before paying by not completing the payment. If you paid by bank or UPI transfer and we have not yet confirmed it, ${emailUs} with your order number and we will cancel the order and return the full amount.

**Cancelling after purchase.** Courses are delivered to your account as soon as payment is confirmed, so a completed purchase is cancelled by requesting a refund from **Purchase History**. The eligibility rules in the Refund Policy above apply. A purchase that is not eligible for a refund cannot be cancelled.

**Cancellation by ${name}.** We may cancel an order if the payment fails or is duplicated, if the price shown was an error, or if we suspect fraud or misuse. If you were charged, we refund the full amount to your original payment method, normally within 5 to 10 business days.

**Failed payments.** If money is debited but the course is not added to your account, your bank or payment provider normally reverses it automatically. If it has not come back within 7 business days, ${hasEmail ? "email" : "write to"} us with your order number.

## Delivery Policy {#delivery-policy}

${name} does not ship physical goods. Every course is delivered digitally: once your payment is confirmed, the course is added to your learner account and is available immediately on the learning platform and in any app we offer when you sign in with the same account. You also receive a confirmation email with your receipt. If a course is not visible within one hour of a successful payment, ${hasEmail ? "email" : "write to"} us with your order number and we will fix it.

Payments made by bank transfer are confirmed manually and may take up to 2 business days to reflect.

## Account Deletion {#account-deletion}

You can ask us to delete your account and personal data at any time${hasEmail ? " by email" : ""}, following the steps on our [account deletion page](/delete-account). Deleting your account ends access to all courses, including paid ones, and does not by itself trigger a refund.

## Contact Us {#contact-us}

For support, purchase questions, or anything else, ${emailUs}. How to reach us is on the [Contact page](/contact).`,
  };
};
