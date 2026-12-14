import { createHmac, timingSafeEqual } from "node:crypto";
import { AuthError } from "./AuthService.js";

// The production server runs as a single process. Never persist raw tickets.
const used = new Map<string, number>();
export function consumeTicket(ticket: unknown, key = process.env.HALL_SSO_KEY ?? "", now = Date.now()) {
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new AuthError("OFFLINE", "尚未启用大厅登录", 503);
  const invalid = new AuthError("BAD_TICKET", "大厅凭证失效，请重试", 401);
  if (typeof ticket !== "string" || ticket.length > 2048) throw invalid;
  const [body, mac, ...extra] = ticket.split(".");
  if (!body || !mac || extra.length) throw invalid;
  const expected = createHmac("sha256", Buffer.from(key, "hex")).update(body).digest("base64url");
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) throw invalid;
  let data;
  try { data = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { throw invalid; }
  if (data?.aud !== "holdem" || typeof data.sub !== "string" || !/^u_[a-f0-9]{12}$/.test(data.sub)
    || typeof data.name !== "string" || !Number.isSafeInteger(data.exp) || data.exp <= now || data.exp > now+30000
    || typeof data.nonce !== "string" || used.has(data.nonce)) throw invalid;
  for (const [id, expiry] of used) if (expiry <= now) used.delete(id);
  used.set(data.nonce, data.exp);
  return { subject: data.sub as string, name: data.name as string };
}
