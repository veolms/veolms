import {
  index,
  layout,
  route,
  type RouteConfigEntry,
} from "@veolms/plugin-sdk";

const marker = "routes/academy-marker.tsx";
const homeMarker = "routes/home-marker.tsx";

export function getAcademyRoutes(): RouteConfigEntry {
  return layout("routes/academy-layout.tsx", { id: "academy-layout" }, [
    index(marker, { id: "root-courses" }),
    route("home", homeMarker, { id: "home-alias", caseSensitive: true }),
    route("dashboard", homeMarker, { id: "dashboard", caseSensitive: true }),
    // "Copy short link" on a staff page: /s/<code> goes on to that page.
    route("s/:code", "routes/short-link.tsx", {
      id: "short-link",
      caseSensitive: true,
    }),
    route("courses", marker, { id: "courses", caseSensitive: true }),
    route("courses/create", marker, {
      id: "course-create",
      caseSensitive: true,
    }),
    route("courses/create/:editTab", marker, {
      id: "course-create-tab",
      caseSensitive: true,
    }),
    route("courses/enrolled", marker, {
      id: "courses-enrolled",
      caseSensitive: true,
    }),
    route("courses/not-enrolled", marker, {
      id: "courses-not-enrolled",
      caseSensitive: true,
    }),
    route("courses/free", marker, {
      id: "courses-free",
      caseSensitive: true,
    }),
    route("courses/wishlist", marker, {
      id: "courses-wishlist",
      caseSensitive: true,
    }),
    route("courses/:courseId/edit/:editTab", marker, {
      id: "course-edit",
      caseSensitive: true,
    }),
    // One lesson on its own full page (opened in a new tab from the
    // curriculum). The page renders its own route inside the shell.
    route(
      "courses/:courseId/edit/lessons/:lessonId",
      "routes/course-lesson-edit.tsx",
      { id: "course-lesson-edit", caseSensitive: true },
    ),
    route("wishlist", marker, { id: "wishlist", caseSensitive: true }),
    route("students", marker, { id: "students", caseSensitive: true }),
    route("students/:username", marker, {
      id: "student-details",
      caseSensitive: true,
    }),
    route("progress", marker, { id: "progress", caseSensitive: true }),
    // Help and feedback: the learner's reports and feedback, and the team's
    // Support page. Each route renders its own page inside the shell.
    route("support", "routes/support/home.tsx", {
      id: "support",
      caseSensitive: true,
    }),
    route("support/new", "routes/support/new.tsx", {
      id: "support-new",
      caseSensitive: true,
    }),
    route("support/:ticketId", "routes/support/ticket.tsx", {
      id: "support-ticket",
      caseSensitive: true,
    }),
    // Certificates: the learner's own, and the public check by code at
    // /verify/<code> (the QR code on each PDF opens it; the PDF prints
    // <site>/verify). Each route renders its own page.
    route("certificates", "routes/certificates/mine.tsx", {
      id: "certificates",
      caseSensitive: true,
    }),
    route("verify/:code", "routes/certificates/verify.tsx", {
      id: "certificate-verify",
    }),
    // The address used before 27 Nov 2026: sends people on to /verify/<code>.
    route("certificate/:code", "routes/certificates/legacy.tsx", {
      id: "certificate-legacy",
    }),
    // The address printed on certificates: type an ID to check it.
    route("verify", "routes/certificates/lookup.tsx", {
      id: "certificate-lookup",
      caseSensitive: true,
    }),
    // Chat: course groups, team groups and private chats (WhatsApp-style).
    route("chat/:roomId?", "routes/chat/chat.tsx", {
      id: "chat",
      caseSensitive: true,
    }),
    // WhatsApp conversations, for the staff who answer them.
    route("chat/whatsapp/:chatId?", "routes/chat/whatsapp.tsx", {
      id: "chat-whatsapp",
      caseSensitive: true,
    }),
    route("tasks/:taskId?", "routes/tasks/tasks.tsx", {
      id: "tasks",
      caseSensitive: true,
    }),
    // Marketing: emails and automations, then WhatsApp messages and their
    // templates.
    route("marketing", marker, { id: "marketing", caseSensitive: true }),
    route("marketing/leads", marker, {
      id: "marketing-leads",
      caseSensitive: true,
    }),
    route("marketing/new", marker, {
      id: "marketing-new",
      caseSensitive: true,
    }),
    route("marketing/links", marker, {
      id: "marketing-links",
      caseSensitive: true,
    }),
    route("marketing/analytics", marker, {
      id: "marketing-analytics",
      caseSensitive: true,
    }),
    route("marketing/templates", marker, {
      id: "marketing-templates",
      caseSensitive: true,
    }),
    route("marketing/templates/:templateId", marker, {
      id: "marketing-template",
      caseSensitive: true,
    }),
    route("marketing/automations", marker, {
      id: "marketing-automations",
      caseSensitive: true,
    }),
    route("marketing/emails/:emailId", marker, {
      id: "marketing-email",
      caseSensitive: true,
    }),
    route("marketing/automations/:automationKey", marker, {
      id: "marketing-automation",
      caseSensitive: true,
    }),
    route("marketing/whatsapp", marker, {
      id: "marketing-whatsapp",
      caseSensitive: true,
    }),
    route("marketing/whatsapp/leads", marker, {
      id: "marketing-whatsapp-leads",
      caseSensitive: true,
    }),
    route("marketing/whatsapp/messages/:campaignId", marker, {
      id: "marketing-whatsapp-message",
      caseSensitive: true,
    }),
    route("marketing/whatsapp/templates", marker, {
      id: "marketing-whatsapp-templates",
      caseSensitive: true,
    }),
    route("marketing/whatsapp/templates/new", marker, {
      id: "marketing-whatsapp-template-new",
      caseSensitive: true,
    }),
    route("marketing/whatsapp/templates/:templateId", marker, {
      id: "marketing-whatsapp-template",
      caseSensitive: true,
    }),
    route("support-inbox/:inboxTab?", "routes/support/inbox.tsx", {
      id: "support-inbox",
      caseSensitive: true,
    }),
    route("progress/:username", marker, {
      id: "progress-learner",
      caseSensitive: true,
    }),
    route("reviews", marker, { id: "reviews", caseSensitive: true }),
    route("quizzes", marker, { id: "quizzes", caseSensitive: true }),
    route("quizzes/create", marker, {
      id: "quiz-create",
      caseSensitive: true,
    }),
    route("quizzes/attempt/:assignmentId", marker, {
      id: "quiz-attempt",
      caseSensitive: true,
    }),
    route("quizzes/:quizId", marker, {
      id: "quiz-edit",
      caseSensitive: true,
    }),
    route("discussions", marker, { id: "discussions", caseSensitive: true }),
    route("discussions/all", marker, {
      id: "discussions-all",
      caseSensitive: true,
    }),
    route("discussions/q-and-a", marker, {
      id: "discussions-q-and-a",
      caseSensitive: true,
    }),
    route("discussions/comments", marker, {
      id: "discussions-comments",
      caseSensitive: true,
    }),
    route("discussions/notes", marker, {
      id: "discussions-notes",
      caseSensitive: true,
    }),
    route("discussions/mentions", marker, {
      id: "discussions-mentions",
      caseSensitive: true,
    }),
    route("discussions/following", marker, {
      id: "discussions-following",
      caseSensitive: true,
    }),
    route("discussions/saved", marker, {
      id: "discussions-saved",
      caseSensitive: true,
    }),
    route("analytics/:analyticsTab?", "routes/analytics-marker.tsx", {
      id: "analytics",
      caseSensitive: true,
    }),
    route("orders", marker, { id: "orders", caseSensitive: true }),
    route("messages", marker, { id: "messages", caseSensitive: true }),
    route("purchase-history", marker, {
      id: "purchase-history",
      caseSensitive: true,
    }),
    route("notifications", marker, {
      id: "notifications",
      caseSensitive: true,
    }),
    route("settings/settings.json", marker, {
      id: "settings-json",
      caseSensitive: true,
    }),
    route("settings/:settingsTab?", "routes/settings-marker.tsx", {
      id: "settings",
      caseSensitive: true,
    }),
    route("coupons", marker, { id: "coupons", caseSensitive: true }),
    // The Home Page screen became the Platform page's first tab; the old
    // address leads there.
    route("home-page", marker, {
      id: "home-page-settings",
      caseSensitive: true,
    }),
    route("platform/:platformTab?", "routes/platform-marker.tsx", {
      id: "platform",
      caseSensitive: true,
    }),
    route("team/:teamTab?", "routes/platform-marker.tsx", {
      id: "team",
      caseSensitive: true,
    }),
    route("invite/:token", marker, { id: "invite", caseSensitive: true }),
    route("coupons/create", marker, {
      id: "coupon-create",
      caseSensitive: true,
    }),
    route("coupons/:couponId", marker, {
      id: "coupon-edit",
      caseSensitive: true,
    }),
    route("workshops", marker, { id: "workshops", caseSensitive: true }),
    route("workshops/new", marker, {
      id: "workshop-create",
      caseSensitive: true,
    }),
    route("workshops/:workshopId/edit", marker, {
      id: "workshop-edit",
      caseSensitive: true,
    }),
    route("workshops/:workshopSlug", marker, {
      id: "workshop-detail",
      caseSensitive: true,
    }),
    route("logout", marker, { id: "logout", caseSensitive: true }),
    route(":username", marker, {
      id: "public-profile",
      caseSensitive: true,
    }),
    route("courses/:courseSlug/overview", marker, {
      id: "course-overview",
      caseSensitive: true,
    }),
    // Coding Lab: the learner's practice, a course's questions, one question.
    route("practice", "routes/practice/home.tsx", {
      id: "practice",
      caseSensitive: true,
    }),
    route("practice/:courseSlug", "routes/practice/course.tsx", {
      id: "practice-course",
      caseSensitive: true,
    }),
    route("practice/:courseSlug/:questionId", "routes/practice/question.tsx", {
      id: "practice-question",
      caseSensitive: true,
    }),
    // Coding challenge: the public page about it, patterns, and the home with
    // what is open in its middle (a problem, a video day, a pattern).
    route("challenge/:slug/about", "routes/challenge/about.tsx", {
      id: "challenge-overview",
      caseSensitive: true,
    }),
    route("challenge/:slug/patterns", "routes/challenge/patterns.tsx", {
      id: "challenge-patterns",
      caseSensitive: true,
    }),
    route("challenge/:slug/:view?/:itemId?", "routes/challenge/home.tsx", {
      id: "challenge-home",
      caseSensitive: true,
    }),
    route("learn/:courseSlug/:lectureSlug?", "routes/learning.tsx", {
      id: "learning",
      caseSensitive: true,
    }),
    // Registered after static catalogue filter routes so `/courses/enrolled` et
    // al. are not treated as legacy course slugs when the router rank ties.
    route("courses/:courseSlug/:lectureSlug?", "routes/legacy-learning.tsx", {
      id: "legacy-learning",
      caseSensitive: true,
    }),
    route("*", marker, { id: "home-fallback", caseSensitive: true }),
  ]);
}
