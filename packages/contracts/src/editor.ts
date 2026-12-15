import { z } from "zod";

/** Editor (VS Code) sign-in: the website hands a short code to the editor. */
export const editorHandoffResponseSchema = z.object({ code: z.string() });
export type EditorHandoffResponse = z.infer<typeof editorHandoffResponseSchema>;

export const editorExchangeRequestSchema = z.object({
  code: z.string().min(1),
});
export type EditorExchangeRequest = z.infer<typeof editorExchangeRequestSchema>;

export const editorExchangeResponseSchema = z.object({
  token: z.string(),
  user: z.object({ id: z.string(), name: z.string() }),
});
export type EditorExchangeResponse = z.infer<
  typeof editorExchangeResponseSchema
>;

export const editorEmbedCodeResponseSchema = z.object({ code: z.string() });
export type EditorEmbedCodeResponse = z.infer<
  typeof editorEmbedCodeResponseSchema
>;
