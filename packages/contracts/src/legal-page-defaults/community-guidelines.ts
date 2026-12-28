import { fillAcademy, type LegalPageDefault } from "./fill.ts";

export const communityGuidelines: LegalPageDefault = (academy) => {
  const { plain, inDescription, name, writeToUs, title } = fillAcademy(academy);
  return {
    title: title(`Community Guidelines | ${plain}`, "Community Guidelines"),
    description: `The rules for taking part in discussions and chats at ${inDescription}.`,
    heading: "Community Guidelines",
    effective: "",
    markdown: `These guidelines apply wherever people talk to each other at ${name}, such as course discussions, reviews, chats and live classes. They belong to our [Terms of Service](/terms).

## Be respectful {#be-respectful}

Treat everyone with respect. Harassment, bullying, hate speech, discrimination, threats and personal attacks are not allowed. Everyone was a beginner once.

## Stay on topic {#stay-on-topic}

Keep posts relevant to the lesson or conversation. Ask clear questions, say what you have tried, and reply where it helps. Do not spam or post the same question in several places.

## No advertising {#no-self-promotion-or-advertising}

Do not promote your own or others’ channels, websites, products or services. Sharing something that truly answers a question is welcome.

## Keep it appropriate and legal {#keep-content-appropriate-and-legal}

Do not post sexually explicit or violent content, anything illegal, harmful software, or pirated software, courses or books. Do not share copies of our courses. Do not spread information you know to be false.

## Respect privacy {#respect-privacy}

Do not share private information about yourself or anyone else, such as phone numbers, addresses or payment details. Do not post private conversations without permission.

## Report a problem {#reporting-a-problem}

If you see a comment that breaks these rules, use **Report** in its menu. For anything else, ${writeToUs}.

## Moderation {#moderation}

Our team may edit, hide or remove content, and may warn, mute or restrict accounts, depending on how serious the problem is. Serious or repeated problems may lead to losing the account, as our Terms of Service say.

## Enjoy and learn {#enjoy-and-learn}

Ask questions, share what you know and help others. Thank you for being part of ${name}.`,
  };
};
