import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const terms: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, hasEmail, emailUs, title } =
    fillAcademy(academy);
  return {
    title: title(`Terms of Service | ${plain}`, "Terms of Service"),
    description: `Terms of Service for the ${inDescription} website, learning platform, and apps.`,
    heading: "Terms of Service",
    effective: "",
    markdown: `These terms are an agreement between you and ${name}. They apply whenever you use the ${name} website, the ${name} learning platform, or any app we offer.

## Who we are and what these terms cover {#who-we-are-and-what-these-terms-cover}

In these terms, “we” and “us” mean ${name}. We provide online education: courses, lessons, exercises, projects, discussions, and the accounts that go with them.

The **“Services”** means all of the following:

-   the ${name} website;
-   the ${name} learning platform, the web application on this website;
-   any app we offer (the “app”), which presents the learning platform on your device; and
-   any other ${name} app or service that links to these terms.

By creating an account, making a purchase, installing the app, or otherwise using the Services, you agree to these terms and to our [Privacy Policy](/privacy), which explains how we handle your information. If you do not agree, do not use the Services.

## Who may use the Services {#who-may-use-the-services}

You must be at least 13 years old to create an account. If you are under 18, you may use the Services only with the consent of a parent or guardian, who agrees to these terms on your behalf and must make any purchase for you. By using the Services you confirm that you meet these requirements and that you are not barred from using them under any applicable law.

## Your account {#your-account}

You sign in with one of the ways shown on the sign-in page, such as Google, a one-time code sent to your email, or a one-time code sent on WhatsApp to your verified number. Before your first purchase we may ask you to verify a mobile number, using a code we send there. You must give accurate information, keep your email and phone accessible, and keep your devices and any Google account you sign in with secure. You are responsible for everything done through your account. One account is for one person; do not share it or let others use your course access.

If you think someone else has used your account, sign out of other devices from your settings and ${emailUs} straight away. We may suspend or restrict an account where reasonably needed to protect learners, investigate misuse, or comply with law.

## Courses, purchases, and access {#courses-purchases-and-access}

Course descriptions, prices, what is included, and the access period are shown on the course or checkout page at the time you buy. Prices are in the currency shown and include applicable taxes where the page says so. A purchase gives you a personal, limited, non-exclusive, non-transferable licence to access the purchased course for the stated access period, subject to these terms.

**Purchases are made on our website only.** Payments are processed by a payment provider such as Razorpay or by bank transfer, as shown at checkout, and the payment provider’s terms apply to the payment itself. The app does not sell courses, does not process payments, and does not offer in-app purchases. Courses you buy on the website are available in the app when you sign in with the same account.

Refunds and cancellations are governed by our [Refund Policy](/policies#refund-policy) and [Cancellation Policy](/policies#cancellation-policy). If a course page and these terms disagree about a specific purchase, the course or checkout details shown when you paid govern that purchase.

## Apps we offer {#the-android-app}

If we offer an app, we grant you a personal, non-transferable, revocable licence to install and use it on devices you own or control, solely to access the Services in line with these terms. The app is licensed, not sold, to you.

-   **App stores:** if you download the app from an app store, the store’s own terms apply too. The store is not a party to these terms and has no obligation to provide support for the app. These terms are between you and ${name} only.
-   **Permissions:** the app asks for permission to send notifications. You can refuse or revoke it at any time in your device’s settings; the app continues to work without it. If offline downloads are offered, downloaded lessons are stored in the app’s private storage, remain our content, are tied to your account and access period, and are removed when you sign out, delete your account, or uninstall the app.
-   **Updates:** we may release updates that add, change, or remove features. Some updates may be required to keep using the app. We may stop supporting the app or particular system versions with reasonable notice.
-   **Restrictions:** you must not modify, reverse-engineer, decompile, repackage, or redistribute the app, extract downloaded lesson files, or bypass its security or content protection, except where the law expressly allows it despite this clause.
-   **Data and charges:** the app streams video and may use significant mobile data. You are responsible for any charges from your network provider.

## Acceptable use {#acceptable-use}

You may use the Services for lawful personal learning. You must not:

-   share account credentials or sign-in codes, or let others use your course access;
-   copy, record, screen-capture, download (except through a download feature we provide), republish, sell, or distribute course materials;
-   scrape, crawl, or systematically extract content or data from the Services;
-   circumvent access controls, signed video links, download protection, or other security measures;
-   upload malware, probe or disrupt our systems, or attempt unauthorised access to any account or system;
-   impersonate anyone, misrepresent your identity, or create accounts for someone else without permission;
-   use the Services to harass or harm others, or in any way that breaks the law or infringes another person’s rights.

## Discussions and content you post {#discussions-and-content-you-post}

Courses include discussions where you can ask questions, reply, and attach files. You keep ownership of what you post. You grant ${name} a worldwide, non-exclusive, royalty-free licence to host, display, reproduce, and distribute your posts within the Services so that other learners can see and respond to them, and to use them to operate, moderate, and improve the Services. This licence continues for posts that remain after you delete your account, which we keep in anonymised form as described in our Privacy Policy.

You are responsible for what you post. Do not post anything illegal, infringing, hateful, harassing, sexually explicit, spam, or that reveals private information about anyone. Our [Community Guidelines](/community-guidelines) set out the full rules. You can report a post from the discussion itself or by ${hasEmail ? "emailing" : "writing to"} us; we review reports and may remove content or restrict accounts that break the rules, without notice where the situation requires it. We do not pre-screen posts and are not responsible for what other learners post, but we will act on reports.

## ${plain} content and intellectual property {#content-and-intellectual-property}

${name} and its licensors own the Services and all course materials, including videos, lesson text, code samples, exercises, quizzes, graphics, the app, and the ${name} name and logo, except for material identified as belonging to someone else. They are protected by copyright, trademark, and other laws. Your purchase or use of the Services does not transfer ownership of any of it to you. Code samples in lessons may be used in your own projects unless a lesson says otherwise; the lessons themselves may not be redistributed.

## Third-party services {#third-party-services}

Sign-in, payments, WhatsApp, SMS and email delivery, hosting, and video delivery rely on third-party providers listed in our Privacy Policy. Links to YouTube and other sites lead to services we do not control. Those services are governed by their own terms. ${name} is not responsible for a third party’s independent service, but contact us if a third-party issue stops you using a course you paid for.

## Availability and changes to the Services {#availability-and-changes-to-the-services}

We work to keep the Services available and course content current, but access may be interrupted for maintenance, security, technical problems, or events outside our reasonable control. We may update, add, or retire parts of the Services or a course. If we retire a course you have paid for before your access period ends, we will offer a reasonable alternative or a proportionate refund.

## Disclaimers and limitation of liability {#disclaimers-and-limitation-of-liability}

Courses are educational material. We do not guarantee a particular job, exam result, income, or learning outcome. To the fullest extent permitted by law, the Services are provided “as is” and “as available”, without warranties of any kind, and ${name} is not liable for indirect, incidental, special, or consequential loss, or for loss of data, profit, or opportunity, arising from use of the Services. Our total liability to you for any claim relating to the Services is limited to the amount you paid us in the 12 months before the claim arose. Nothing in these terms limits a right or remedy that cannot lawfully be limited, including your rights under the consumer protection law that applies.

## Suspension, termination, and deleting your account {#suspension-termination-and-deleting-your-account}

You may stop using the Services at any time and may ask us ${hasEmail ? "by email " : ""}to delete your account, as described on our [account deletion page](/delete-account). Deleting your account ends your access to all courses, including paid ones, and cannot be undone.

We may suspend or terminate your access if you materially breach these terms, create a security or legal risk, or if we must do so by law. Where practical we will tell you why and give you a chance to fix the problem. Termination for breach does not entitle you to a refund. Clauses that by their nature should survive, including sections 7, 8, 11, and 13, continue after termination.

## Governing law and disputes {#governing-law-and-disputes}

These terms are governed by the law that applies to our agreement with you. Any dispute will be subject to the courts that have jurisdiction under that law, except that you may bring a consumer claim in the forum available to you under applicable consumer protection law. Before starting formal proceedings, please contact us so we can try to resolve the issue.

## Changes to these terms {#changes-to-these-terms}

We may revise these terms as the Services or legal requirements change. The current version is always on this page. For material changes we will notify you by email or in the app at least 15 days before they take effect. Continued use after that date means the updated terms apply.

## Contact and complaints {#contact-and-grievance-officer}

For questions about these terms, your account, or to raise a complaint, ${emailUs}. How to reach us is also on the [Contact page](/contact). We acknowledge complaints within 48 hours and aim to resolve them within 30 days.`,
  };
};
