/** The site itself: links to hand out, and when its HTTPS certificate expires. */

/**
 * Links handed to other people start on plain http://: a device that has not installed the
 * certificate yet then lands on the install guide instead of a browser security warning, and is
 * forwarded to https:// once it trusts the certificate.
 */
export function shareableUrl(pathAndQuery: string): string {
  const origin =
    window.location.protocol === "https:" ? `http://${window.location.host}` : window.location.origin;
  return `${origin}${pathAndQuery}`;
}

/** When the HTTPS certificate expires (ms since epoch); null without HTTPS or when unknown. */
export async function fetchCertExpiresAt(): Promise<number | null> {
  try {
    const res = await fetch("/api/server-info", { cache: "no-store" });
    const data = (await res.json()) as { certExpiresAt?: number | null };
    return typeof data.certExpiresAt === "number" ? data.certExpiresAt : null;
  } catch {
    return null;
  }
}
