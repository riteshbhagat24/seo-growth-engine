/**
 * How the crawler names itself: the token robots.txt groups are matched against, and the User-Agent every request
 * carries (plain fetches and the browser alike).
 */

/** Product token matched against robots.txt User-agent lines. */
export const ROBOTS_TOKEN = "SEOGrowthEngineBot";

const BOT_VERSION = "1.0";

/** The app's public page about the crawler (`app/bot` in apps/web). */
export const BOT_INFO_PATH = "/bot";

/**
 * Where a webmaster can read about the crawler: the info page of the deployment that sent the request. It comes
 * from APP_URL, so it follows the app's address. Null when that address is not one a stranger could open (unset,
 * local, or not https).
 */
export function botInfoUrl(appUrl: string | undefined = process.env.APP_URL): string | null {
  let u: URL;
  try {
    u = new URL((appUrl ?? "").trim());
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname.endsWith(".localhost") || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" || local) return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}${BOT_INFO_PATH}`;
}

/** `Mozilla/5.0 (compatible; SEOGrowthEngineBot/1.0; +https://app.example.com/bot)`, or the same without the address. */
export function botUserAgent(appUrl: string | undefined = process.env.APP_URL): string {
  const info = botInfoUrl(appUrl);
  return `Mozilla/5.0 (compatible; ${ROBOTS_TOKEN}/${BOT_VERSION}${info ? `; +${info}` : ""})`;
}
