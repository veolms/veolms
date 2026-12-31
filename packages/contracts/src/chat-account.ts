/**
 * Whose page (or waiting message) a chat request comes from, or who did what
 * waited on the device for the internet (a comment, a like, a note, a quiz):
 * the account's id.
 * On a shared computer another person can sign in while a page is still open;
 * the browser then sends the old page's requests with the new session. The API
 * refuses those with `CHAT_OTHER_ACCOUNT` instead of writing in that person's
 * name. It grants nothing, and an app that does not send it works as before.
 */
export const CHAT_ACCOUNT_HEADER = "x-chat-account";
export const CHAT_OTHER_ACCOUNT = "CHAT_OTHER_ACCOUNT";
