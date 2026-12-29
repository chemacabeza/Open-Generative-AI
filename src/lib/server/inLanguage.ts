import { LANGUAGE_COOKIE, type Language } from "../studios";

/** /zh/studio/layers was the Chinese page. Now it is /studio/layers, with the language kept in a cookie. */
export const inLanguage = (language: Language) => async (_request: Request, { params }: { params: Promise<{ rest?: string[] }> }) => {
  const rest = ((await params).rest ?? []).map(encodeURIComponent).join("/");
  return new Response(null, { status: 307, headers: { Location: `/${rest}`, "Set-Cookie": `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=31536000; SameSite=Lax` } });
};
