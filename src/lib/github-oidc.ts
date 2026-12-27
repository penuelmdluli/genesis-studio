// Proof that a request comes from one GitHub Actions workflow of ours.
// GitHub signs a short-lived token for every run that asks for one, so no
// shared secret has to be stored on either side.

const ISSUER = "https://token.actions.githubusercontent.com";

export interface WorkflowIdentity {
  /** "owner/repo" */
  repository: string;
  /** Path of the workflow file inside the repository. */
  workflow: string;
  /** Full ref, such as "refs/heads/main". */
  ref: string;
  audience: string;
}

type Jwk = JsonWebKey & { kid?: string };

function decode(part: string): Uint8Array<ArrayBuffer> {
  const text = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

const json = (part: string) => JSON.parse(new TextDecoder().decode(decode(part))) as Record<string, unknown>;

/** True only for an unexpired token that GitHub signed for exactly this workflow. */
export async function isWorkflow(token: string, want: WorkflowIdentity, now = Date.now() / 1000): Promise<boolean> {
  try {
    const [head, body, signature, extra] = token.split(".");
    if (!head || !body || !signature || extra !== undefined) return false;
    const { alg, kid } = json(head);
    if (alg !== "RS256" || !kid) return false;

    const c = json(body);
    const file = `${want.repository}/${want.workflow}@${want.ref}`;
    if (
      c.iss !== ISSUER ||
      c.aud !== want.audience ||
      c.repository !== want.repository ||
      c.ref !== want.ref ||
      c.workflow_ref !== file ||
      typeof c.exp !== "number" ||
      c.exp < now ||
      (typeof c.nbf === "number" && c.nbf > now + 60)
    ) {
      return false;
    }

    const res = await fetch(`${ISSUER}/.well-known/jwks`);
    if (!res.ok) return false;
    const { keys } = (await res.json()) as { keys: Jwk[] };
    const jwk = keys.find((k) => k.kid === kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      decode(signature),
      new TextEncoder().encode(`${head}.${body}`)
    );
  } catch {
    return false;
  }
}
