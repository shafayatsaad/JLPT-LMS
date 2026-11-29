import "server-only";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

/** Rewrites server-side storage links to the configured API origin that the browser can reach. */
export function getBrowserStorageUrl(signedUrl: string | null | undefined): string | null {
  if (!signedUrl) return null;
  const config = getSupabasePublicConfig();
  if (!config) return signedUrl;

  try {
    const url = new URL(signedUrl);
    const publicApi = new URL(config.url);
    url.protocol = publicApi.protocol;
    url.hostname = publicApi.hostname;
    url.port = publicApi.port;
    url.pathname = `${publicApi.pathname.replace(/\/$/, "")}${url.pathname}`;
    return url.toString();
  } catch {
    return null;
  }
}
