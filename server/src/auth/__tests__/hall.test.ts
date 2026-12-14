import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { consumeTicket } from "../hall.js";

const key = randomBytes(32).toString("hex");
function issue(aud = "holdem") {
  const body = Buffer.from(JSON.stringify({
    sub: "u_123456789abc", aud, name: "Alice", exp: 31000, nonce: randomUUID()
  })).toString("base64url");
  return body + "." + createHmac("sha256", Buffer.from(key, "hex")).update(body).digest("base64url");
}
it("allows one exchange only", () => {
  const ticket = issue();
  expect(consumeTicket(ticket,key,1000).name).toBe("Alice");
  expect(() => consumeTicket(ticket,key,1100)).toThrow();
});
it("rejects tampering, missing configuration, wrong audience, and expired tickets", () => {
  expect(() => consumeTicket(issue()+"x",key,1000)).toThrow();
  expect(() => consumeTicket(issue(),"",1000)).toThrow();
  expect(() => consumeTicket(issue("other"),key,1000)).toThrow();
  expect(() => consumeTicket(issue(),key,31000)).toThrow();
});
