// ============================================
// GENESIS STUDIO — cartoon reels for some of our own Facebook pages
// ============================================
// POST /api/cartoon-pages   (multipart form)
//
// The keys of these pages are stored only here. The cartoon job in
// penuelmdluli/ai-video-factory makes the reels and calls this route with the
// signed identity of its own GitHub workflow. Nobody else gets in, a page key
// never leaves the Worker, and only the pages in PAGES can be touched.
//
//   action=check                      → which page the key opens
//   action=latest                     → the newest reels, so nothing goes up twice
//   action=comments                   → how many comments the newest reels have
//   action=post    file, caption, at  → publishes one reel, now or at that time (unix seconds)
//   action=status  video              → whether Facebook accepted that reel
//   action=takeback video             → deletes a scheduled reel that is not out yet
//   action=info                       → the page's text and pictures (for a backup)
//   action=text    about, description → the page's text
//   action=picture | action=cover     file → the page's pictures

import { NextRequest, NextResponse } from "next/server";
import { isWorkflow } from "@/lib/github-oidc";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const GRAPH = "https://graph.facebook.com/v24.0";
const WORKFLOW = {
  repository: "penuelmdluli/ai-video-factory",
  workflow: ".github/workflows/object-shows.yml",
  ref: "refs/heads/main",
  audience: "ivideostudio-cartoon-pages",
};
const PAGES: Record<string, { id: string; tokenEnv: string }> = {
  phone: { id: "104120995511039", tokenEnv: "FB_PAGE_TOKEN_limitless_you" }, // Mzansi Tech Live
  fridge: { id: "106788301081578", tokenEnv: "FB_PAGE_TOKEN_health_wellness" }, // Herbal Organic Life
  family: { id: "105512739117796", tokenEnv: "FB_PAGE_TOKEN_penuel" }, // Penuel Mdluli
};

class Refused extends Error {}

export async function POST(req: NextRequest) {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!(await isWorkflow(bearer, WORKFLOW))) return new NextResponse("Not found", { status: 404 });

  const form = await req.formData();
  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };
  const page = Object.hasOwn(PAGES, text("page")) ? PAGES[text("page")] : null;
  if (!page) return NextResponse.json({ error: "unknown page" }, { status: 400 });
  const token = process.env[page.tokenEnv];
  if (!token) return NextResponse.json({ error: "no key is saved for this page" }, { status: 400 });

  // The key travels in a header, so it can never show up in an error's address.
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(path.startsWith("https://") ? path : `${GRAPH}/${path}`, {
      ...init,
      headers: { Authorization: `OAuth ${token}`, ...init.headers },
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
      error?: { message?: string; code?: number };
    };
    if (!res.ok || body.error) {
      throw new Refused(`Facebook said no (${res.status}): ${body.error?.message || "no reason given"} [code ${body.error?.code}]`);
    }
    return body;
  };
  const send = (fields: Record<string, string>, file?: File) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    if (file) body.set("source", file);
    return { method: "POST", body };
  };
  const upload = form.get("file");
  const file = upload && typeof upload !== "string" ? upload : null;

  try {
    const me = await call("me?fields=id,name,followers_count");
    if (me.id !== page.id) throw new Refused(`this key opens another page (${me.id})`);

    switch (text("action")) {
      case "check":
        return NextResponse.json(me);
      case "latest":
        return NextResponse.json(await call(`${page.id}/video_reels?fields=id,description,created_time,views&limit=25`));
      case "comments":
        return NextResponse.json(
          await call(`${page.id}/video_reels?fields=id,created_time,comments.limit(0).summary(true)&limit=25`)
        );
      case "info": {
        const info = await call(`${page.id}?fields=id,name,about,description,category,website,cover{source,id}`);
        const picture = await call(`${page.id}/picture?redirect=false&width=1080&height=1080`);
        return NextResponse.json({ ...info, picture: picture.data });
      }
      case "status": {
        const video = text("video");
        if (!/^\d+$/.test(video)) throw new Refused("status needs a video number");
        return NextResponse.json(await call(`${video}?fields=status`));
      }
      case "takeback": {
        const video = text("video");
        if (!/^\d+$/.test(video)) throw new Refused("takeback needs a video number");
        const { status } = (await call(`${video}?fields=status`)) as {
          status?: { publishing_phase?: { publish_status?: string } };
        };
        // Only a reel that nobody has seen yet: never something that is on the page.
        const state = status?.publishing_phase?.publish_status;
        if (state !== "scheduled") throw new Refused(`this reel is not waiting to be published (${state || "no answer"})`);
        return NextResponse.json(await call(video, { method: "DELETE" }));
      }
      case "text":
        return NextResponse.json(await call(page.id, send({ about: text("about"), description: text("description") })));
      case "picture":
        if (!file) throw new Refused("no picture was sent");
        return NextResponse.json(await call(`${page.id}/picture`, send({}, file)));
      case "cover": {
        if (!file) throw new Refused("no picture was sent");
        const photo = await call(`${page.id}/photos`, send({ published: "false" }, file));
        return NextResponse.json(await call(page.id, send({ cover: String(photo.id) })));
      }
      case "post": {
        const caption = text("caption");
        if (!file || !caption) throw new Refused("a reel needs a file and a caption");
        // Facebook keeps a scheduled reel and publishes it by itself. It wants at least 10 minutes' notice.
        const at = text("at");
        const ahead = Number(at) - Date.now() / 1000;
        if (at && !(/^\d+$/.test(at) && ahead > 15 * 60 && ahead < 28 * 86400)) {
          throw new Refused("a reel can be scheduled from 15 minutes to 28 days ahead");
        }
        const when: Record<string, string> = at
          ? { video_state: "SCHEDULED", scheduled_publish_time: at }
          : { video_state: "PUBLISHED" };
        const { video_id } = await call(`${page.id}/video_reels`, send({ upload_phase: "start" }));
        await call(`https://rupload.facebook.com/video-upload/v24.0/${video_id}`, {
          method: "POST",
          headers: { offset: "0", file_size: String(file.size), "Content-Type": "application/octet-stream" },
          body: await file.arrayBuffer(),
        });
        await call(
          `${page.id}/video_reels`,
          send({ upload_phase: "finish", video_id: String(video_id), ...when, description: caption })
        );
        return NextResponse.json({ video_id });
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (err) {
    // Only our own wording goes back: a network error could quote anything.
    return NextResponse.json({ error: err instanceof Refused ? err.message : "the call to Facebook failed" }, { status: 502 });
  }
}
