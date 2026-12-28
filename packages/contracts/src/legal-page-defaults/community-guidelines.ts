import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const communityGuidelines: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, emailUs, title } = fillAcademy(academy);
  return {
    title: title(`Community Guidelines | ${plain}`, "Community Guidelines"),
    description: `Rules for respectful, helpful participation in ${inDescription} course discussions and communities.`,
    heading: "Community Guidelines",
    effective: "",
    markdown: `These guidelines apply wherever ${name} learners talk to each other: course discussions on the learning platform and in any app we offer, and any other community we run. They form part of our [Terms of Service](/terms).

## Be respectful {#be-respectful}

Treat everyone with respect. Harassment, bullying, hate speech, discrimination, threats, and personal attacks are not allowed. Be mindful of your language and avoid offensive, inappropriate, or inflammatory remarks. Everyone was a beginner once.

## Stay on topic {#stay-on-topic}

Keep discussions relevant to the lesson or channel. Ask clear questions, share what you have tried, and reply where it helps. Do not spam, flood, or post the same question in several places.

## No self-promotion or advertising {#no-self-promotion-or-advertising}

Do not promote your own or others’ channels, websites, products, services, or job offers. Sharing a genuinely useful resource that answers a question is welcome.

## Keep content appropriate and legal {#keep-content-appropriate-and-legal}

Do not post sexually explicit content, violence, illegal material, malware, or pirated software, courses, or books, including ${name} courses. Do not share copied course videos or materials. Avoid spreading unverified or misleading information.

## Respect privacy {#respect-privacy}

Do not share private information about yourself or anyone else, such as phone numbers, addresses, email addresses, or payment details. Do not post screenshots of private conversations without consent.

## Reporting a problem {#reporting-a-problem}

If you see a post that breaks these rules, report it. In course discussions, use the **Report** option on the post and choose a reason; reports are confidential and the person reported does not see who filed it. Elsewhere, message a moderator or admin privately. You can also ${emailUs} with a link or screenshot. We review every report, usually within 2 business days.

## Moderation {#moderation}

Instructors, moderators, and admins may edit, hide, or remove content, and may warn, mute, restrict, or ban accounts, depending on how serious the breach is. Their decisions are final. If you are asked to stop a behaviour or move a discussion, please do so promptly. Repeated or serious breaches may lead to termination of your ${name} account under our Terms of Service, without a refund.

## Enjoy and learn {#enjoy-and-learn}

Ask questions, share what you know, help others, and have fun learning and growing together. Thank you for being part of the ${name} community.`,
  };
};
