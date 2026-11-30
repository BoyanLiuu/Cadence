import { NextResponse } from "next/server";

import {
  MAX_PAGE_BYTES,
  PAGE_SIG_PARAM,
  PAGE_URL_PARAM,
  pageProxyConfigured,
  pageSignatureValid,
  prepareForFrame,
} from "@/lib/extract/page-proxy";
import { fetchFeed } from "@/lib/ingest/fetch";
import { decode } from "@/lib/ingest/sniff";
import { guardUrl } from "@/lib/net/guard";

/*
 * `GET /api/page` — the publisher's own page, served through this origin so
 * the reading pane's "Original" view can be the height of its content.
 *
 * WHY IT HAS TO COME THROUGH HERE. A cross-origin iframe will not say how tall
 * it is: `contentDocument` throws. Measured on three real pages at the pane's
 * width — 22,231px, 25,708px and 900px — so there is no fixed height that is
 * not wrong by an order of magnitude on something. Same-origin, the height can
 * be read and the frame sized to it: one scrollbar, and the page sits inside
 * the reader instead of in a box.
 *
 * ---------------------------------------------------------------------------
 * THIS SERVES THIRD-PARTY HTML FROM OUR ORIGIN
 * ---------------------------------------------------------------------------
 * Which is the thing `sanitize.ts` exists to prevent, so it is worth being
 * explicit that nothing here is trusted and that the defences do not rely on
 * parsing being correct:
 *
 *  1. `Content-Security-Policy: script-src 'none'` — the browser will not
 *     execute script in this document whatever the markup contains. Also
 *     `object-src 'none'` and `form-action 'none'`, so plugins and form posts
 *     are out. THIS IS THE LOAD-BEARING LAYER: it holds even if the stripping
 *     below has a hole.
 *  2. The iframe adds `sandbox="allow-same-origin"` and withholds
 *     `allow-scripts`, which disables scripting by a second mechanism.
 *  3. `prepareForFrame` removes `<script>` and `<noscript>` before serving.
 *
 * `X-Content-Type-Options: nosniff` and an explicit `text/html; charset=utf-8`
 * keep the browser from deciding this is something else.
 *
 * ---------------------------------------------------------------------------
 * WHAT STOPS IT BEING AN OPEN PROXY — the same four as `/api/img`
 * ---------------------------------------------------------------------------
 *  1. THE SIGNATURE, proving this server produced the address. Keyed with a
 *     `page\0` prefix so an image signature cannot be replayed here — the
 *     image route's content-type allowlist is what stops IT returning a page,
 *     and sharing a keyspace would hand back exactly that.
 *  2. THE GUARD, which decides whether the address may be fetched at all. The
 *     signature does not answer that: the addresses we sign come out of
 *     publisher feeds. Re-run here because a signature is replayable and a
 *     name can start resolving somewhere else after it was issued.
 *  3. THE CONTENT-TYPE CHECK — HTML only. Without it this is a general proxy
 *     for anything on the internet, wearing our origin.
 *  4. THE SIZE CAP, `MAX_PAGE_BYTES`, its own number: the body is read into
 *     memory to inject `<base>`, so this is a memory bound on an endpoint
 *     anyone with a signed URL can fire.
 *
 * NOT AUTHENTICATED, like `/api/img` and for the same reason: the signature
 * already answers the question a session would, and a reader with a session
 * can already see the article the page belongs to. There is no reader data in
 * the response — it is a public page fetched on their behalf.
 *
 * NOT CACHED. The image proxy sets a year because an image at a URL is the
 * same image; a page is not, and a stale copy of someone's article served from
 * our origin is a worse failure than fetching it again.
 */

export const runtime = "nodejs";

/** Refusals say nothing about why — see `/api/img` for the reasoning. */
function refuse(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  if (!pageProxyConfigured()) {
    console.error("[page] CADENCE_IMG_SECRET is not set; refusing every request.");
    return refuse(503);
  }

  const params = new URL(request.url).searchParams;
  const target = params.get(PAGE_URL_PARAM);
  const signature = params.get(PAGE_SIG_PARAM);
  if (target === null || signature === null) return refuse(400);

  /*
   * NO OTHER PARAMETERS. The signature covers `u` alone, so `&n=1`, `&n=2` all
   * verify while being distinct cache keys — one signed address becoming
   * unlimited fetches at the publisher. Refused rather than ignored, because
   * ignoring them is what made them free. (`/api/img` learned this first.)
   */
  if ([...params.keys()].some((key) => key !== PAGE_URL_PARAM && key !== PAGE_SIG_PARAM)) {
    return refuse(400);
  }

  // The signature before any work, and certainly before any name resolution.
  if (!pageSignatureValid(target, signature)) return refuse(403);

  const guard = await guardUrl(target);
  if (!guard.ok) return refuse(403);

  /*
   * `validate` OFF — the fourth argument is the guard, the fifth the cap.
   * `fetchFeed` re-guards every redirect hop, which is why it is used here
   * rather than a bare `fetch`: the headers that matter belong to the document
   * at the end of the chain, and every hop on the way is a fresh chance to
   * land somewhere internal.
   */
  const outcome = await fetchFeed(guard.url.href, undefined, undefined, guardUrl, MAX_PAGE_BYTES);
  if (outcome.kind !== "changed") return refuse(502);

  /*
   * HTML ONLY. `text/html` and `application/xhtml+xml`; anything else and this
   * stops being a page proxy and starts being a proxy.
   */
  const type = (outcome.contentType ?? "").toLowerCase();
  if (!type.includes("text/html") && !type.includes("application/xhtml+xml")) {
    return refuse(415);
  }

  /*
   * DECODED BY THE DECLARED CHARSET, through the same function the feed and
   * extraction paths use. Served as UTF-8 afterwards, so a windows-1252 page
   * is not handed to the browser with the wrong label.
   */
  const html = decode(outcome.body, outcome.contentType ?? undefined).text;

  return new NextResponse(prepareForFrame(html, outcome.landedUrl), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      /*
       * `script-src 'none'` is the defence this route rests on. `base-uri` is
       * left open deliberately — we INJECT a `<base>` pointing at the
       * publisher so their relative assets resolve, and locking it would break
       * the styling this view exists for. `frame-ancestors 'self'` keeps the
       * proxied copy embeddable only by us.
       */
      "Content-Security-Policy": [
        "script-src 'none'",
        "object-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
      ].join("; "),
      "Referrer-Policy": "no-referrer",
    },
  });
}
