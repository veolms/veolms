import {
  SITE_PAGE_SCHEMA_VERSION,
  type SitePageDocument,
  type SitePageType,
  type SiteSampleImage,
  type SiteSection,
  type SiteSectionStyle,
  type SiteThemeId,
} from "@veolms/contracts";
import { presetSection, sitePreset } from "./presets.ts";

/** What a template is for, as the template picker groups them. */
export const SITE_TEMPLATE_GROUPS = [
  { id: "home", label: "Home" },
  { id: "sales", label: "Course sales" },
  { id: "workshop", label: "Workshop or webinar" },
  { id: "bio", label: "Link in bio" },
  { id: "lead", label: "Free download" },
  { id: "soon", label: "Coming soon" },
  { id: "about", label: "About" },
] as const;
export type SiteTemplateGroup = (typeof SITE_TEMPLATE_GROUPS)[number]["id"];

/**
 * A whole page to start from (PRD TPL-01), built from the template
 * research (side notes, builder-template-design-research.md): bands that
 * alternate, a face and pictures early, specific words, a call to action
 * every two or three sections. Theme-neutral: tones and the theme's own
 * gradients, never fixed colours, so every theme and brand colour fits.
 */
export interface SiteTemplate {
  id: string;
  group: SiteTemplateGroup;
  name: string;
  /** One line: who or what it suits. */
  bestFor: string;
  /** The page type it is filed under (a hint only). */
  pageType: SitePageType;
  sections: readonly TemplateSection[];
}

interface TemplateSection {
  preset: string;
  settings?: Record<string, unknown>;
  style?: SiteSectionStyle;
}

const COURSES = { kind: "courses" } as const;
const NONE = { kind: "none" } as const;

function section(
  preset: string,
  settings?: Record<string, unknown>,
  style?: SiteSectionStyle,
): TemplateSection {
  return { preset, settings, style };
}

const button = (label: string) => ({ label, link: COURSES });
const noButton = { label: "", link: NONE };
const sample = (kind: SiteSampleImage, alt: string) => ({
  src: "",
  alt,
  sample: kind,
});

// Bands. A shaped edge sits on the top of a coloured band that follows a
// plain one, so the colour beyond it is the page's own.
const inverseBand = (edge: "curve" | "tilt" = "curve"): SiteSectionStyle => ({
  dividerTop: edge,
});
const glowHero: SiteSectionStyle = {
  background: { kind: "gradient", preset: 3 },
};
const brandGradient: SiteSectionStyle = {
  background: { kind: "gradient", preset: 1 },
};

const COMPANY_NAMES = [
  "Northwind",
  "Kite Pay",
  "Lumen Labs",
  "Orbit Health",
  "Sahyadri Systems",
  "BrightPath",
];
const logos = (heading: string) =>
  section(
    "logos-marquee",
    {
      heading,
      tone: "muted",
      spacing: "sm",
      items: COMPANY_NAMES.map((name) => ({
        name,
        image: { src: "", alt: "" },
      })),
    },
    { width: "full" },
  );

const quote = (q: string, name: string, detail: string) => ({
  quote: q,
  name,
  detail,
});

const footer = (tone = "inverse") =>
  section("footer-simple", { tone, tagline: "" });

export const SITE_TEMPLATES: readonly SiteTemplate[] = [
  // --- Home -------------------------------------------------------------
  {
    id: "home-classic",
    group: "home",
    name: "Classic academy",
    bestFor: "A school with several courses that wants a full home page.",
    pageType: "home",
    sections: [
      section("header-classic", {
        links: [
          { label: "Courses", link: COURSES },
          { label: "Free lessons", link: COURSES },
        ],
        button: button("Start learning"),
      }),
      section(
        "hero-split",
        {
          eyebrow: "Job-ready skills, in Hindi and English",
          heading: "Learn to code the way companies actually hire.",
          subheading:
            "Project-first courses in Web Dev, DSA and Data, with mentors who reply within 24 hours.",
          image: sample("learner", "A learner coding at a laptop"),
          primary: button("Browse courses"),
          secondary: button("Watch a free lesson"),
        },
        glowHero,
      ),
      logos("Our learners now work at"),
      section("courses-grid", {
        heading: "Pick a path. Finish with a portfolio.",
        intro:
          "Every course ends with three projects you can show in an interview.",
        tone: "default",
      }),
      section(
        "features-bento",
        {
          tone: "muted",
          heading: "Why learners finish here",
          intro:
            "Most online courses are finished by 1 in 10 people. These are the reasons ours are not.",
          items: [
            {
              mark: "🎥",
              title: "Live doubt sessions every Sunday",
              text: "Bring the bug you are stuck on; leave with it fixed.",
            },
            {
              mark: "🗣️",
              title: "Hindi + English subtitles",
              text: "Every lesson, both languages.",
            },
            {
              mark: "🧑‍💻",
              title: "Code reviews on every project",
              text: "A mentor reads your code, line by line.",
            },
            {
              mark: "🎓",
              title: "Certificate with a shareable link",
              text: "Add it to LinkedIn in one click.",
            },
          ],
        },
        { card: "bordered" },
      ),
      section(
        "stats-band",
        {
          tone: "inverse",
          spacing: "sm",
          items: [
            { value: "38,000+", label: "learners from 900+ colleges" },
            { value: "4.8/5", label: "average from 12,400 reviews" },
            { value: "1,100+", label: "offer letters shared by learners" },
          ],
        },
        inverseBand(),
      ),
      section("testimonials-grid", {
        heading: "Real people, real offer letters.",
        items: [
          quote(
            "Got my first internship in week 9. The projects did the talking.",
            "Sneha R.",
            "3rd year, VIT Pune",
          ),
          quote(
            "The Sunday doubt calls are why I didn't quit in month two.",
            "Aman K.",
            "Frontend developer, Bengaluru",
          ),
          quote(
            "I finally understood DSA because every topic had a real problem.",
            "Fatima S.",
            "SDE intern, Hyderabad",
          ),
        ],
      }),
      section("instructor-left", {
        tone: "muted",
        name: "Rahul Verma",
        role: "Founder · 8 years building products",
        bio: "Rahul has reviewed 2,000+ resumes and sat on the other side of the interview. Everything here is taught the way hiring teams check it.",
        photo: sample("teacher-man", "Rahul Verma, founder"),
        stats: [
          { value: "8 yrs", label: "at product companies" },
          { value: "2,000+", label: "resumes reviewed" },
        ],
        button: noButton,
      }),
      section(
        "faq-accordion",
        {
          heading: "Questions, answered.",
          items: [
            {
              question: "Are the courses in Hindi or English?",
              answer:
                "Both. Every lesson has Hindi and English subtitles, and the doubt sessions run in Hinglish.",
            },
            {
              question: "I'm a complete beginner. Is this for me?",
              answer:
                "Yes. Every path starts from zero and builds up with small projects.",
            },
            {
              question: "What if it isn't for me?",
              answer:
                "Ask for a refund within 7 days and get every rupee back.",
            },
            {
              question: "Is there EMI?",
              answer:
                "Yes, from ₹1,250 a month on most courses, with 0% interest.",
            },
          ],
        },
        { width: "narrow" },
      ),
      section(
        "cta-gradient",
        {
          heading: "Your first project starts today.",
          text: "Start with a free lesson. No card needed.",
          button: button("Start learning free"),
          spacing: "lg",
        },
        { ...brandGradient, dividerTop: "curve" },
      ),
      section("footer-columns", {
        tone: "inverse",
        tagline: "Learn what jobs actually need.",
      }),
    ],
  },
  {
    id: "home-teacher",
    group: "home",
    name: "One teacher",
    bestFor: "A single creator whose face and story sell the courses.",
    pageType: "home",
    sections: [
      section("header-minimal", { links: [], button: button("My courses") }),
      section("hero-split", {
        eyebrow: "Hi, I'm Priya 👋",
        heading: "I help self-taught designers land their first UX job.",
        subheading:
          "9 years designing at product companies. Now I teach the parts bootcamps skip.",
        image: sample("teacher-woman", "Priya, the teacher"),
        primary: button("See my courses"),
        secondary: button("Free portfolio checklist"),
      }),
      section("stats-inline", {
        tone: "muted",
        spacing: "sm",
        items: [
          { value: "62,000", label: "newsletter readers" },
          { value: "4,300", label: "students taught" },
          { value: "180K", label: "followers on Instagram" },
        ],
      }),
      section("courses-row", {
        heading: "Start where you are.",
        intro:
          "A free mini-course if you're curious, a full programme if you're serious.",
        tone: "default",
      }),
      section("about-left", {
        tone: "accent",
        eyebrow: "My story",
        heading: "I was rejected 37 times before my first design job.",
        text: "Here's what changed, and why I now teach portfolios before Figma. Every lesson is the thing I wish someone had told me in year one.",
        image: sample("workspace", "Priya's desk"),
        facts: [
          { text: "9 years in product design" },
          { text: "Mentor to 300+ designers" },
        ],
        button: button("Read my story"),
      }),
      section("testimonials-spotlight", {
        heading: "What students say",
        items: [
          quote(
            "Priya's feedback on my case study got me three interview calls in a week.",
            "Karthik M.",
            "Product designer, Bengaluru",
          ),
        ],
      }),
      section("social-cards", {
        tone: "muted",
        heading: "Learn with me for free",
        items: [
          {
            network: "youtube",
            label: "Weekly 10-min portfolio teardowns",
            link: { kind: "url", href: "https://www.youtube.com/" },
          },
          {
            network: "instagram",
            label: "Daily design tips",
            link: { kind: "url", href: "https://www.instagram.com/" },
          },
          {
            network: "linkedin",
            label: "Job leads every Friday",
            link: { kind: "url", href: "https://www.linkedin.com/" },
          },
        ],
      }),
      section(
        "cta-split",
        {
          tone: "inverse",
          heading: "One design lesson every Sunday.",
          text: "Join 62,000 designers. No spam, leave in one click.",
          button: button("Join free"),
          spacing: "lg",
        },
        inverseBand(),
      ),
      footer(),
    ],
  },
  {
    id: "home-bold",
    group: "home",
    name: "Bold and colourful",
    bestFor: "Creative skills and young audiences: video, content, music.",
    pageType: "home",
    sections: [
      section("header-classic", {
        links: [{ label: "Courses", link: COURSES }],
        button: button("Join free"),
      }),
      section("hero-gradient", {
        eyebrow: "New: Reels Editing 2.0 is live",
        heading: "Edit videos people can't scroll past.",
        subheading:
          "Premiere, CapCut and DaVinci, taught by editors who've cut for channels with 10M+ subscribers.",
        image: sample("device", "The editing course on a laptop"),
        primary: button("Start for ₹0"),
        secondary: button("See student reels"),
        spacing: "lg",
      }),
      logos("Our students edit for"),
      section(
        "features-cards",
        {
          heading: "Three skills, one studio.",
          intro: "",
          items: [
            {
              mark: "⚡",
              title: "Hook the first 3 seconds",
              text: "Openings that stop the thumb, with 40 real examples.",
            },
            {
              mark: "🎧",
              title: "Sound design that sells",
              text: "Music, risers and silence, used on purpose.",
            },
            {
              mark: "🎨",
              title: "Colour like a cinematographer",
              text: "One look, every clip, in five minutes.",
            },
          ],
        },
        { card: "elevated", hover: "lift" },
      ),
      section(
        "courses-grid",
        { tone: "brand", heading: "Choose your track.", intro: "" },
        inverseBand("tilt"),
      ),
      section("testimonials-marquee", {
        heading: "12,000 editors and counting.",
        items: [
          quote(
            "My reels went from 2K to 90K views in a month.",
            "Ishaan P.",
            "Creator, Delhi",
          ),
          quote(
            "Landed my first paid client in week 4.",
            "Riya D.",
            "Freelance editor",
          ),
          quote(
            "The colour module alone paid for the course.",
            "Zoya M.",
            "YouTuber, 240K subs",
          ),
          quote(
            "Finally, editing lessons that aren't boring.",
            "Arjun T.",
            "Student, Mumbai",
          ),
        ],
      }),
      section("video-wide", {
        tone: "muted",
        heading: "Watch a full lesson, free.",
        text: "14 minutes on J-cuts and L-cuts. No sign-up needed.",
        poster: sample("video", "A free lesson"),
        button: noButton,
      }),
      section(
        "cta-gradient",
        {
          heading: "Your first edit is 10 minutes away.",
          text: "",
          button: button("Join free"),
          spacing: "lg",
        },
        { ...brandGradient, dividerTop: "tilt" },
      ),
      footer(),
    ],
  },

  // --- Course sales -----------------------------------------------------
  {
    id: "sales-long",
    group: "sales",
    name: "Full sales page",
    bestFor: "A flagship course that needs every reason to buy.",
    pageType: "landing",
    sections: [
      section("header-minimal", {
        links: [],
        button: button("Enroll – ₹4,999"),
      }),
      section(
        "hero-split",
        {
          eyebrow: "Self-paced · 62 lessons · Hindi + English",
          heading:
            "Go from “I know some JavaScript” to shipping React apps in 60 days.",
          subheading:
            "Five real projects, code reviews and an interview-prep module. ₹4,999 (MRP ₹9,999), or ₹1,250 a month. 7-day refund.",
          image: sample("video", "Course trailer"),
          primary: button("Enroll for ₹4,999"),
          secondary: button("Watch the trailer"),
        },
        glowHero,
      ),
      logos("Learners now ship React at"),
      section(
        "text-narrow",
        {
          heading:
            "You've watched 40 hours of tutorials and still freeze at a blank file.",
          body: "Tutorials show you the finished code. Interviews ask you to write it.\n\nThere is no portfolio to show, and the questions are about hooks you have never used in a real app.\n\nThis course fixes the gap: you build, break and ship five apps yourself.",
        },
        { width: "narrow" },
      ),
      section("features-checklist", {
        tone: "muted",
        heading: "In 60 days you will…",
        items: [
          { mark: "✓", title: "Build and deploy 5 apps", text: "" },
          { mark: "✓", title: "Explain hooks in an interview", text: "" },
          { mark: "✓", title: "Use React Query and Zustand", text: "" },
          { mark: "✓", title: "Write tests that don't break", text: "" },
          { mark: "✓", title: "Ship your portfolio site", text: "" },
          {
            mark: "✓",
            title: "Read other people's React code with ease",
            text: "",
          },
        ],
      }),
      section("testimonials-grid", {
        heading: "They were stuck too.",
        items: [
          quote(
            "Two months in, I shipped my first freelance React project.",
            "Neha G.",
            "Frontend developer",
          ),
          quote(
            "The code reviews taught me more than a year of YouTube.",
            "Siddharth R.",
            "SDE-1, Pune",
          ),
          quote(
            "I could finally answer the hooks questions in interviews.",
            "Pooja V.",
            "React developer, Chennai",
          ),
        ],
      }),
      section("cta-card", {
        heading: "Start today. Lifetime access.",
        text: "₹4,999 one time, or ₹1,250 a month.",
        button: button("Enroll for ₹4,999"),
        spacing: "sm",
      }),
      section("features-steps", {
        tone: "muted",
        heading: "How the 60 days are laid out.",
        items: [
          {
            mark: "1",
            title: "Weeks 1–2 · Foundations",
            text: "Components, props, state, the way React thinks.",
          },
          {
            mark: "2",
            title: "Weeks 3–4 · State and data",
            text: "Fetching, caching and global state.",
          },
          {
            mark: "3",
            title: "Weeks 5–6 · Routing and auth",
            text: "Real apps with log-in and protected pages.",
          },
          {
            mark: "4",
            title: "Weeks 7–8 · Testing and speed",
            text: "Tests that last, apps that feel instant.",
          },
          {
            mark: "5",
            title: "Week 9 · Interview sprint",
            text: "Mock interviews and your portfolio, polished.",
          },
        ],
      }),
      section(
        "instructor-left",
        {
          tone: "inverse",
          name: "Arjun Mehta",
          role: "Your teacher · 7 years shipping React at scale",
          bio: "Ex-frontend lead at a large e-commerce company. 300K learners on YouTube. Still writes code every day.",
          photo: sample("teacher-man", "Arjun Mehta"),
          stats: [
            { value: "300K", label: "YouTube subscribers" },
            { value: "7 yrs", label: "in production React" },
            { value: "40+", label: "conference talks" },
          ],
          button: noButton,
        },
        inverseBand(),
      ),
      section("testimonials-wall", {
        heading: "2,140 learners. Here's what they say.",
        items: [
          quote(
            "Clear, practical, and the projects look great on a resume.",
            "Rohit B.",
            "Hyderabad",
          ),
          quote(
            "The best money I've spent on learning.",
            "Ananya K.",
            "Bengaluru",
          ),
          quote(
            "Arjun explains the why, not just the how.",
            "Varun S.",
            "Noida",
          ),
          quote(
            "Got a 60% hike after switching to frontend.",
            "Meghna P.",
            "Pune",
          ),
          quote(
            "Finished it in 7 weeks while working full time.",
            "Kabir N.",
            "Mumbai",
          ),
          quote("Interview prep module is gold.", "Shreya T.", "Kolkata"),
        ],
      }),
      section(
        "features-cards",
        {
          tone: "muted",
          heading: "Included free when you enroll today.",
          items: [
            {
              mark: "📘",
              title: "Interview question bank",
              text: "120 questions with model answers.",
            },
            {
              mark: "🖼️",
              title: "Portfolio template",
              text: "Deploy yours in an afternoon.",
            },
            {
              mark: "💬",
              title: "Private community",
              text: "Ask, share and find study partners.",
            },
          ],
        },
        { card: "bordered" },
      ),
      section(
        "pricing-single",
        {
          heading: "One price. Everything included.",
          intro: "GST included. 0% EMI available.",
          plans: [
            {
              name: "React in 60 Days",
              price: "₹4,999",
              compareAt: "₹9,999",
              period: "one-time · or ₹1,250/month × 4",
              features:
                "62 lessons, lifetime access\n5 real projects\nCode reviews\nInterview prep module\nQuestion bank (120 Qs)\nPortfolio template\nPrivate community\nCertificate",
              button: button("Enroll now"),
              highlight: true,
              badge: "Launch price",
            },
          ],
          note: "",
        },
        glowHero,
      ),
      section("guarantee-row", {
        tone: "muted",
        spacing: "sm",
        badge: "7-day refund",
        heading: "7-day, no-questions refund.",
        text: "Watch the first two modules. If it's not for you, email us and get 100% back.",
      }),
      section(
        "faq-accordion",
        {
          heading: "Still deciding?",
          items: [
            {
              question: "Do I need to know JavaScript?",
              answer:
                "The basics: variables, functions and arrays. A free refresher is included.",
            },
            {
              question: "How long per day?",
              answer:
                "About 45 minutes, five days a week, finishes it in 60 days.",
            },
            {
              question: "Hindi or English?",
              answer: "English videos with Hindi and English subtitles.",
            },
            {
              question: "Will I get a certificate?",
              answer: "Yes, with a link you can share on LinkedIn.",
            },
            {
              question: "What if I fall behind?",
              answer: "You keep lifetime access, so go at your own pace.",
            },
          ],
        },
        { width: "narrow" },
      ),
      section(
        "cta-gradient",
        {
          heading: "Sixty days from now you could be shipping.",
          text: "Or you could be on tutorial number 41.",
          button: button("Enroll for ₹4,999"),
          spacing: "lg",
        },
        { ...brandGradient, dividerTop: "curve" },
      ),
      section("buybar-offer", {
        title: "React in 60 Days",
        price: "₹4,999",
        compareAt: "₹9,999",
        button: button("Enroll"),
      }),
      footer(),
    ],
  },
  {
    id: "sales-short",
    group: "sales",
    name: "Short and sharp",
    bestFor: "Low-priced courses where people decide quickly.",
    pageType: "landing",
    sections: [
      section("header-minimal", {
        links: [],
        button: button("Get it – ₹1,499"),
      }),
      section(
        "hero-split",
        {
          eyebrow: "4 hours · 28 lessons · certificate",
          heading: "The Excel your finance interviewer expects you to know.",
          subheading:
            "VLOOKUP to pivot tables to a 3-statement model, in one weekend. ₹1,499 (MRP ₹3,999), instant access.",
          image: sample("device", "The course on a laptop"),
          primary: button("Get it for ₹1,499"),
          secondary: noButton,
        },
        glowHero,
      ),
      section("stats-inline", {
        tone: "default",
        spacing: "sm",
        items: [
          { value: "9,800", label: "students" },
          { value: "4.9★", label: "from 1,320 reviews" },
          { value: "4 hrs", label: "start to finish" },
        ],
      }),
      section("features-list", {
        tone: "muted",
        heading: "What you'll be able to do by Sunday night.",
        items: [
          {
            mark: "🔎",
            title: "Find anything in 50,000 rows",
            text: "XLOOKUP, INDEX-MATCH and filters that don't break.",
          },
          {
            mark: "📊",
            title: "Turn data into a pivot table",
            text: "And explain it in an interview.",
          },
          {
            mark: "🧮",
            title: "Build a 3-statement model",
            text: "Income, balance sheet and cash flow, linked.",
          },
          {
            mark: "⚡",
            title: "Work twice as fast",
            text: "The 25 shortcuts analysts use all day.",
          },
        ],
      }),
      section("testimonials-grid", {
        heading: "Freshers who used it in interviews.",
        items: [
          quote(
            "The modelling round was exactly what we practised.",
            "Harsh V.",
            "Analyst, Mumbai",
          ),
          quote(
            "Best ₹1,499 I spent before placements.",
            "Divya R.",
            "MBA student, Pune",
          ),
          quote("Short, clear, no fluff.", "Nikhil J.", "CA Inter"),
        ],
      }),
      section("instructor-card", {
        tone: "muted",
        name: "Neha Kapoor, CA",
        role: "6 years in equity research",
        bio: "Neha builds the models analysts use every day and teaches them the way interviewers test them.",
        photo: sample("teacher-woman-2", "Neha Kapoor"),
        stats: [],
        button: noButton,
      }),
      section("faq-columns", {
        heading: "Quick answers",
        items: [
          {
            question: "Which Excel version?",
            answer: "Excel 2016 or later, or Microsoft 365.",
          },
          {
            question: "Can I learn on my phone?",
            answer: "You can watch, but practise on a laptop.",
          },
          { question: "Refund?", answer: "7 days, no questions asked." },
          {
            question: "Certificate?",
            answer: "Yes, when you finish all lessons.",
          },
        ],
      }),
      section(
        "cta-split",
        {
          tone: "brand",
          heading: "₹1,499. Less than one textbook.",
          text: "7-day refund if it doesn't help.",
          button: button("Get instant access"),
          spacing: "lg",
        },
        inverseBand(),
      ),
      section("buybar-offer", {
        title: "Excel for Finance Freshers",
        price: "₹1,499",
        compareAt: "₹3,999",
        button: button("Get it"),
      }),
      footer(),
    ],
  },
  {
    id: "sales-launch",
    group: "sales",
    name: "Launch with a deadline",
    bestFor: "A cohort or early-bird offer with a closing date.",
    pageType: "landing",
    sections: [
      section("countdown-banner", {
        tone: "brand",
        heading: "Early-bird ends soon. Save ₹5,000.",
        text: "",
        button: button("Reserve my seat"),
      }),
      section("header-minimal", { links: [], button: button("Apply now") }),
      section(
        "hero-split",
        {
          eyebrow: "Cohort 4 · 6 weeks live · Tue and Sat, 8 PM IST",
          heading: "Design, test and present a real product in 6 weeks.",
          subheading:
            "Max 40 seats so every project gets feedback. ₹14,999 early-bird (₹19,999 after). 23 of 40 seats left.",
          image: sample("team", "A live cohort session"),
          primary: button("Reserve my seat – ₹14,999"),
          secondary: noButton,
        },
        glowHero,
      ),
      logos("Past members work at"),
      section("features-steps", {
        heading: "Six weeks. One shipped case study.",
        items: [
          { mark: "1", title: "Research", text: "Talk to real users." },
          {
            mark: "2",
            title: "Define",
            text: "Pick the problem worth solving.",
          },
          { mark: "3", title: "Ideate", text: "Many ideas, fast." },
          { mark: "4", title: "Prototype", text: "Clickable in Figma." },
          { mark: "5", title: "Test", text: "Five users, honest notes." },
          { mark: "6", title: "Demo day", text: "Present to hiring managers." },
        ],
      }),
      section("video-split", {
        tone: "muted",
        heading: "Watch Cohort 3's demo day.",
        text: "12 projects, 3 job offers within a month.",
        poster: sample("video", "Cohort 3 demo day"),
        button: noButton,
      }),
      section("testimonials-spotlight", {
        heading: "From the last cohort",
        items: [
          quote(
            "The live critique is worth ten times the price.",
            "Aditi S.",
            "Now a product designer",
          ),
        ],
      }),
      section(
        "instructor-right",
        {
          tone: "inverse",
          name: "Vikram Rao",
          role: "Lead mentor, with 3 industry mentors",
          bio: "Vikram has led design teams for 11 years and hired 60+ designers. You present to him every Saturday.",
          photo: sample("teacher-man", "Vikram Rao"),
          stats: [
            { value: "11 yrs", label: "leading design teams" },
            { value: "60+", label: "designers hired" },
          ],
          button: noButton,
        },
        inverseBand(),
      ),
      section(
        "countdown-boxes",
        {
          heading: "Early-bird price closes in",
          text: "After that it's ₹19,999, and seats close at 40.",
          button: button("Reserve my seat"),
        },
        glowHero,
      ),
      section("pricing-cards", {
        heading: "Pick your price while it lasts.",
        intro: "GST included. Pay in 3 parts at no extra cost.",
        plans: [
          {
            name: "Early-bird",
            price: "₹14,999",
            compareAt: "₹19,999",
            period: "or 3 × ₹5,000",
            features:
              "6 weeks live\nWeekly 1:1 critique\nDemo day with hiring managers\nRecordings for life",
            button: button("Reserve my seat"),
            highlight: true,
            badge: "Save ₹5,000",
          },
          {
            name: "Regular",
            price: "₹19,999",
            compareAt: "",
            period: "from next week",
            features: "Everything in Early-bird",
            button: button("Join the waitlist"),
            highlight: false,
            badge: "",
          },
        ],
        note: "",
      }),
      section("guarantee-badge", {
        tone: "muted",
        spacing: "sm",
        badge: "Risk-free",
        heading: "Attend week 1 risk-free.",
        text: "If it's not right for you, get a full refund before week 2 starts.",
      }),
      section(
        "faq-accordion",
        {
          heading: "Before you apply",
          items: [
            {
              question: "How much time each week?",
              answer: "About 6 hours: two live sessions and project work.",
            },
            {
              question: "Are sessions recorded?",
              answer: "Yes, every session, for life.",
            },
            {
              question: "I'm a beginner. Can I join?",
              answer:
                "Yes, if you have tried Figma once. We share a prep pack.",
            },
            {
              question: "What if seats fill?",
              answer: "You join the Cohort 5 waitlist with the same price.",
            },
          ],
        },
        { width: "narrow" },
      ),
      section(
        "cta-banner",
        {
          tone: "brand",
          heading: "23 seats left at ₹14,999.",
          text: "",
          button: button("Reserve my seat"),
          spacing: "lg",
        },
        inverseBand("tilt"),
      ),
      section("buybar-offer", {
        title: "Product Design Sprint · Cohort 4",
        price: "₹14,999",
        compareAt: "₹19,999",
        button: button("Reserve"),
      }),
      footer(),
    ],
  },

  // --- Workshops --------------------------------------------------------
  {
    id: "workshop-live",
    group: "workshop",
    name: "Live workshop",
    bestFor: "A paid live session on a set date.",
    pageType: "landing",
    sections: [
      section("header-minimal", { links: [], button: button("Book – ₹499") }),
      section(
        "hero-split",
        {
          eyebrow: "LIVE WORKSHOP · SAT 11 AM–2 PM IST",
          heading:
            "Build your startup's operating system in Notion, live with me.",
          subheading:
            "Leave with a working CRM, hiring tracker and weekly-review template, built in the session. Recording included. 312 founders booked.",
          image: sample("teacher-man", "Kabir Shah, your host"),
          primary: button("Book my seat – ₹499"),
          secondary: noButton,
        },
        glowHero,
      ),
      section("countdown-boxes", {
        tone: "muted",
        spacing: "sm",
        heading: "Starts in",
        text: "",
        button: noButton,
      }),
      section("features-checklist", {
        heading: "You'll leave with",
        items: [
          { mark: "✓", title: "A CRM for leads and investors", text: "" },
          { mark: "✓", title: "A hiring tracker", text: "" },
          { mark: "✓", title: "A weekly review template", text: "" },
          { mark: "✓", title: "6 ready-made templates", text: "" },
          { mark: "✓", title: "The recording, for life", text: "" },
        ],
      }),
      section("features-steps", {
        tone: "muted",
        heading: "The 3 hours, minute by minute.",
        items: [
          { mark: "11:00", title: "Workspace set-up", text: "" },
          { mark: "11:40", title: "Build the CRM", text: "" },
          { mark: "12:30", title: "Break", text: "" },
          { mark: "12:40", title: "Hiring tracker", text: "" },
          { mark: "1:30", title: "Live Q&A", text: "" },
        ],
      }),
      section("instructor-left", {
        name: "Kabir Shah",
        role: "Your host · Notion ambassador",
        bio: "Kabir has set up Notion for 200+ startups, from 3-person teams to 300.",
        photo: sample("teacher-man", "Kabir Shah"),
        stats: [{ value: "200+", label: "startups set up" }],
        button: noButton,
      }),
      section("testimonials-grid", {
        tone: "muted",
        heading: "From the last 4 workshops",
        items: [
          quote(
            "We replaced three tools the same afternoon.",
            "Ritika A.",
            "Founder, Gurugram",
          ),
          quote(
            "Worth 10× the price. The templates alone saved a week.",
            "Manav S.",
            "COO, Bengaluru",
          ),
          quote("Practical from minute one.", "Leena F.", "Founder, Kochi"),
        ],
      }),
      section(
        "pricing-single",
        {
          heading: "₹499 for the whole workshop.",
          intro: "GST invoice on request.",
          plans: [
            {
              name: "Notion for Founders",
              price: "₹499",
              compareAt: "",
              period: "live session + recording",
              features:
                "3 hours live\nRecording for life\n6 templates\nLive Q&A",
              button: button("Book my seat"),
              highlight: true,
              badge: "",
            },
          ],
          note: "",
        },
        glowHero,
      ),
      section("faq-columns", {
        tone: "muted",
        heading: "Good to know",
        items: [
          {
            question: "Can't attend live?",
            answer: "You get the recording the same evening.",
          },
          {
            question: "Do I need a paid Notion plan?",
            answer: "No, the free plan works.",
          },
          {
            question: "Invoice and GST?",
            answer: "Yes, enter your GSTIN at checkout.",
          },
          {
            question: "Refund?",
            answer: "Full refund up to 24 hours before the start.",
          },
        ],
      }),
      section(
        "cta-gradient",
        {
          heading: "Saturday, 11 AM. Bring your laptop.",
          text: "",
          button: button("Book my seat – ₹499"),
          spacing: "lg",
        },
        { ...brandGradient, dividerTop: "curve" },
      ),
      section("buybar-offer", {
        title: "Notion for Founders · Sat 11 AM",
        price: "₹499",
        compareAt: "",
        button: button("Book"),
      }),
      footer(),
    ],
  },
  {
    id: "workshop-webinar",
    group: "workshop",
    name: "Free webinar",
    bestFor: "A free online class that leads to a course.",
    pageType: "landing",
    sections: [
      section("header-minimal", { links: [], button: noButton }),
      section(
        "hero-split",
        {
          eyebrow: "FREE MASTERCLASS · THU 7 PM IST",
          heading:
            "How to land your first 10 freelance clients without cold-DMing strangers.",
          subheading:
            "60 minutes, live Q&A, and the exact proposal template I use. 2,180 registered. Replay for registrants only.",
          image: sample("teacher-woman", "Meera Joshi, your host"),
          primary: button("Save my free seat"),
          secondary: noButton,
        },
        glowHero,
      ),
      section(
        "features-list",
        {
          heading: "In 60 minutes you'll learn",
          items: [
            {
              mark: "1",
              title: "The “warm 50” list",
              text: "Where your first three clients already are.",
            },
            {
              mark: "2",
              title: "The one-page proposal",
              text: "The template that wins 1 in 3 pitches.",
            },
            {
              mark: "3",
              title: "Pricing without fear",
              text: "How to quote ₹40,000 and hear yes.",
            },
          ],
        },
        { width: "narrow" },
      ),
      section("instructor-card", {
        tone: "muted",
        name: "Meera Joshi",
        role: "Freelance copywriter · ₹1.2 Cr billed",
        bio: "Meera has taught 9,000 freelancers how to find clients who pay on time.",
        photo: sample("teacher-woman", "Meera Joshi"),
        stats: [],
        button: noButton,
      }),
      section("testimonials-grid", {
        heading: "What past attendees did next",
        items: [
          quote(
            "Two clients within a week of the class.",
            "Sana K.",
            "Designer, Lucknow",
          ),
          quote(
            "I raised my rates and nobody blinked.",
            "Dev P.",
            "Developer, Indore",
          ),
          quote(
            "The proposal template is pure gold.",
            "Ritu M.",
            "Writer, Jaipur",
          ),
        ],
      }),
      section(
        "cta-card",
        {
          tone: "inverse",
          heading: "Seats are capped at 500 live.",
          text: "Thursday, 7 PM IST. Free.",
          button: button("Save my free seat"),
          spacing: "lg",
        },
        inverseBand(),
      ),
      footer(),
    ],
  },

  // --- Link in bio --------------------------------------------------------
  {
    id: "bio-links",
    group: "bio",
    name: "Link in bio",
    bestFor: "The one link on your Instagram or YouTube profile.",
    pageType: "link_in_bio",
    sections: [
      section(
        "links-stack",
        {
          name: "Rohan Verma",
          bio: "Personal finance for your first salary · 410K on Instagram",
          image: sample("teacher-man", "Rohan Verma"),
          items: [
            {
              label: "Salary to SIP: 21-day money course · ₹999",
              link: COURSES,
            },
            { label: "Free budget sheet", link: COURSES },
            { label: "Book a 1:1 call (₹1,500)", link: COURSES },
            {
              label: "Latest YouTube video",
              link: { kind: "url", href: "https://www.youtube.com/" },
            },
          ],
        },
        { background: { kind: "gradient", preset: 3 }, card: "glass" },
      ),
      section("social-row", { heading: "", tone: "default" }),
      section("cta-card", {
        tone: "muted",
        heading: "Every Monday: one money move, 3 minutes.",
        text: "Join 58,000 readers.",
        button: button("Join free"),
        spacing: "sm",
      }),
      footer("default"),
    ],
  },

  // --- Lead magnet --------------------------------------------------------
  {
    id: "lead-freebie",
    group: "lead",
    name: "Free guide",
    bestFor: "Giving away a free guide to grow your list.",
    pageType: "landing",
    sections: [
      section("header-minimal", { links: [], button: noButton }),
      section(
        "hero-split",
        {
          eyebrow: "FREE · 42-page PDF + planner",
          heading:
            "Post your first 8 YouTube videos in 30 days, even with a phone camera.",
          subheading:
            "The day-by-day plan I gave my first 100 students. Join 31,000 creators. Unsubscribe anytime.",
          image: sample("guide", "The free starter kit"),
          primary: button("Send me the kit"),
          secondary: noButton,
        },
        glowHero,
      ),
      section(
        "features-checklist",
        {
          tone: "muted",
          heading: "Inside the kit",
          items: [
            { mark: "✓", title: "Niche finder worksheet (p. 4)", text: "" },
            {
              mark: "✓",
              title: "30 video ideas you can use (p. 11)",
              text: "",
            },
            { mark: "✓", title: "Phone filming set-up (p. 18)", text: "" },
            { mark: "✓", title: "Thumbnail checklist (p. 27)", text: "" },
            { mark: "✓", title: "30-day planner", text: "" },
          ],
        },
        { width: "narrow" },
      ),
      section("testimonials-spotlight", {
        heading: "",
        items: [
          quote(
            "Day 30: eight videos up, 1,200 subscribers. I just followed the sheet.",
            "Tanvi",
            "@tanvicooks",
          ),
        ],
      }),
      section("about-left", {
        tone: "muted",
        eyebrow: "Made by",
        heading: "Sameer started on a ₹9,000 phone.",
        text: "Today his channel has 640K subscribers. The kit is everything he wishes he had on day one.",
        image: sample("teacher-man", "Sameer"),
        facts: [{ text: "640K subscribers" }, { text: "12,000 students" }],
        button: noButton,
      }),
      section(
        "cta-card",
        {
          tone: "inverse",
          heading: "Get the kit. It's free.",
          text: "",
          button: button("Send me the kit"),
          spacing: "lg",
        },
        inverseBand(),
      ),
      footer(),
    ],
  },

  // --- Coming soon --------------------------------------------------------
  {
    id: "soon",
    group: "soon",
    name: "Coming soon",
    bestFor: "Before your first course opens.",
    pageType: "landing",
    sections: [
      section(
        "hero-centered",
        {
          tone: "inverse",
          eyebrow: "Opening January",
          heading: "A data analytics bootcamp built for working professionals.",
          subheading:
            "Weekend live classes, real company datasets, placement support. Founding members get 40% off. 1,460 people already waiting.",
          image: { src: "", alt: "" },
          primary: button("Join the waitlist"),
          secondary: noButton,
          spacing: "lg",
        },
        { background: { kind: "gradient", preset: 4 } },
      ),
      section("countdown-boxes", {
        tone: "inverse",
        spacing: "sm",
        heading: "Doors open in",
        text: "",
        button: noButton,
      }),
      section(
        "features-cards",
        {
          tone: "muted",
          heading: "What's coming",
          items: [
            {
              mark: "📅",
              title: "Weekend-only live classes",
              text: "Learn without quitting your job.",
            },
            {
              mark: "📊",
              title: "Real datasets",
              text: "From Indian startups, not toy examples.",
            },
            {
              mark: "🤝",
              title: "1:1 career mentor",
              text: "From day one to your first offer.",
            },
          ],
        },
        { card: "elevated" },
      ),
      section("social-row", { heading: "Follow along", tone: "muted" }),
      footer(),
    ],
  },

  // --- About --------------------------------------------------------------
  {
    id: "about",
    group: "about",
    name: "About us",
    bestFor: "Telling visitors who you are and why you teach.",
    pageType: "landing",
    sections: [
      section("header-classic", {
        links: [{ label: "Courses", link: COURSES }],
        button: button("Browse courses"),
      }),
      section(
        "hero-split",
        {
          eyebrow: "Our story",
          heading:
            "We started in a hostel room with one laptop and 14 students.",
          subheading:
            "Six years later: 38,000 learners in 900 colleges. Same promise: teach what jobs actually need.",
          image: sample("team", "Our team"),
          primary: button("Browse courses"),
          secondary: noButton,
        },
        glowHero,
      ),
      section("text-columns", {
        tone: "muted",
        heading: "What we believe",
        body: "Skills over certificates. Every course ends with work you can show.\n\nTeachers who still do the job. Our teachers ship code, designs and campaigns every week.\n\nHelp that shows up. A real person answers your doubt within 24 hours.",
      }),
      section("stats-inline", {
        spacing: "sm",
        items: [
          { value: "2019", label: "founded" },
          { value: "38,000+", label: "learners" },
          { value: "22", label: "teachers" },
          { value: "4.8★", label: "average rating" },
        ],
      }),
      section("about-right", {
        tone: "muted",
        eyebrow: "The founder",
        heading: "Why Rahul quit his job to teach.",
        text: "After eight years building products, Rahul kept meeting graduates who knew theory and couldn't ship. So he started teaching the way teams actually work, one project at a time.",
        image: sample("teacher-man", "Rahul, our founder"),
        facts: [
          { text: "8 years in product" },
          { text: "2,000+ resumes reviewed" },
        ],
        button: noButton,
      }),
      section(
        "testimonials-spotlight",
        {
          tone: "inverse",
          heading: "",
          items: [
            quote(
              "This is the first course I actually finished.",
              "Imran K.",
              "Now a software engineer",
            ),
          ],
        },
        inverseBand(),
      ),
      section(
        "cta-split",
        {
          heading: "Come learn with us.",
          text: "Start with a free lesson today.",
          button: button("Browse courses"),
          spacing: "lg",
        },
        brandGradient,
      ),
      section("footer-columns", {
        tone: "inverse",
        tagline: "Learn what jobs actually need.",
      }),
    ],
  },
];

/** A template by its id. */
export function siteTemplate(id: string): SiteTemplate | undefined {
  return SITE_TEMPLATES.find((entry) => entry.id === id);
}

/** The sections of a template, new, in a theme. */
export function templateSections(
  template: SiteTemplate,
  themeId: SiteThemeId,
): SiteSection[] {
  return template.sections.map(({ preset: presetId, settings, style }) => {
    const entry = sitePreset(presetId);
    if (!entry) throw new Error(`Unknown preset ${presetId}`);
    const made = presetSection(
      settings
        ? { ...entry, settings: { ...entry.settings, ...settings } }
        : entry,
      themeId,
    );
    return style
      ? ({ ...made, style: { ...made.style, ...style } } as SiteSection)
      : made;
  });
}

/** A new page document from a template. */
export function templatePage(
  template: SiteTemplate,
  title: string,
  themeId: SiteThemeId,
): SitePageDocument {
  return {
    schemaVersion: SITE_PAGE_SCHEMA_VERSION,
    seo: { title, description: "" },
    sections: templateSections(template, themeId),
  };
}
