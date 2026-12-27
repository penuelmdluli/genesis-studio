// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isWorkflow } from "@/lib/github-oidc";

const want = { repository: "o/r", workflow: ".github/workflows/a.yml", ref: "refs/heads/main", audience: "aud" };
const now = 1_800_000_000;
const good = {
  iss: "https://token.actions.githubusercontent.com",
  aud: "aud",
  repository: "o/r",
  ref: "refs/heads/main",
  workflow_ref: "o/r/.github/workflows/a.yml@refs/heads/main",
  exp: now + 300,
};
const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
let ours: CryptoKeyPair, other: CryptoKeyPair;

async function sign(claims: object, key = ours, head: object = { alg: "RS256", kid: "k1" }) {
  const text = `${b64(JSON.stringify(head))}.${b64(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(text));
  return `${text}.${b64(new Uint8Array(sig))}`;
}

beforeAll(async () => {
  const make = () =>
    crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"]
    ) as Promise<CryptoKeyPair>;
  [ours, other] = [await make(), await make()];
});

afterEach(() => vi.unstubAllGlobals());

async function check(token: string) {
  const jwk = { ...(await crypto.subtle.exportKey("jwk", ours.publicKey)), kid: "k1" };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [jwk] })));
  return isWorkflow(token, want, now);
}

describe("isWorkflow", () => {
  it("lets in the right workflow", async () => expect(await check(await sign(good))).toBe(true));

  it.each([
    ["another repository", { repository: "x/r" }],
    ["another branch", { ref: "refs/heads/dev" }],
    ["a pull request", { ref: "refs/pull/1/merge" }],
    ["another workflow file", { workflow_ref: "o/r/.github/workflows/b.yml@refs/heads/main" }],
    ["another audience", { aud: "else" }],
    ["another issuer", { iss: "https://example.com" }],
    ["an expired token", { exp: now - 1 }],
    ["a token without an end", { exp: undefined }],
  ])("refuses %s", async (_, change) => expect(await check(await sign({ ...good, ...change }))).toBe(false));

  it("refuses a token somebody else signed", async () => expect(await check(await sign(good, other))).toBe(false));
  it("refuses an unsigned token", async () =>
    expect(await check(await sign(good, ours, { alg: "none", kid: "k1" }))).toBe(false));
  it("refuses changed contents", async () => {
    const [h, , s] = (await sign({ ...good, ref: "refs/heads/dev" })).split(".");
    expect(await check(`${h}.${b64(JSON.stringify(good))}.${s}`)).toBe(false);
  });
  it.each(["", "abc", "a.b.c", "a.b.c.d"])("refuses %j", async (t) => expect(await check(t)).toBe(false));
});
