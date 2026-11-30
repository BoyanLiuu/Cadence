import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * Signing the page proxy's addresses.
 *
 * ---------------------------------------------------------------------------
 * WHY A PAGE PROXY EXISTS AT ALL, which is a higher bar than the image one
 * ---------------------------------------------------------------------------
 * "Original" shows the publisher's own page in an iframe. Pointed at their
 * address directly it works, and it cannot be made to feel like part of this
 * app: a cross-origin frame will not tell us how tall its content is —
 * `contentDocument` throws a `SecurityError` — so the frame has to be a fixed
 * box with its own scrollbar. Measured on three of Josh Comeau's pages at the
 * reading pane's width: 22,231px, 25,708px and 900px. A fixed height is wrong
 * by 25x across that range, and there is no way to tell which page you have.
 *
 * Served through THIS origin the frame is same-origin, so its height can be
 * read and the frame sized to its content. One scrollbar, ours; the header
 * scrolls away; the page genuinely sits inside the reader.
 *
 * ---------------------------------------------------------------------------
 * AND WHY THAT IS THE RISKY ONE
 * ---------------------------------------------------------------------------
 * This serves third-party HTML from our own origin, which is the precise thing
 * `sanitize.ts` exists to prevent. If anything in it executes, it executes with
 * our cookies. So the route's defences are not "a sanitiser" but three
 * independent layers, each of which alone would stop it:
 *
 *   1. `Content-Security-Policy: script-src 'none'` on the response. The
 *      browser refuses to execute script in that document, whatever the markup
 *      says. This is the reliable one — it does not depend on our parsing.
 *   2. `sandbox="allow-same-origin"` on the iframe, WITHOUT `allow-scripts`.
 *      Sandboxing disables scripting independently of the CSP.
 *   3. `<script>` elements stripped server-side before the HTML is served.
 *
 * Layer 3 is the one a bug can live in, which is exactly why it is third.
 *
 * SIGNED, LIKE THE IMAGE PROXY, so this is not an open proxy: only an address
 * this server produced can be requested. `CADENCE_IMG_SECRET` is reused rather
 * than inventing a second secret to configure and forget — both proxies are
 * the same capability pointed at different content types, and a second key is
 * one more thing to ship unset.
 *
 * FAILS CLOSED on an unconfigured secret: `signPageUrl` returns null and the
 * caller falls back to framing the publisher's address directly, which is
 * worse-looking and safe.
 */

export const PAGE_URL_PARAM = "u";
export const PAGE_SIG_PARAM = "s";

/**
 * How much of a page will be proxied.
 *
 * Its OWN number rather than the feed cap. A page is read into memory to have
 * its `<base>` injected, so this is a memory bound on an endpoint anyone with
 * a signed URL can fire. Josh Comeau's article measured 548KB; 4 MiB leaves
 * room for the heaviest documentation page without making the ceiling
 * interesting.
 */
export const MAX_PAGE_BYTES = 4 * 1024 * 1024;

/**
 * The signing key, or null when none is configured.
 *
 * READ PER CALL rather than captured at module load, for the same reason as
 * the image proxy: a module-level constant is evaluated once per process, so a
 * key rotated under a warm serverless instance would keep signing with the old
 * one until that instance died.
 */
function secret(): string | null {
  const value = process.env.CADENCE_IMG_SECRET;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Whether the proxy can operate at all. */
export function pageProxyConfigured(): boolean {
  return secret() !== null;
}

/*
 * A DIFFERENT KEYSPACE FROM THE IMAGE PROXY, from the same secret.
 *
 * The prefix matters: without it a signature minted for `/api/img` would
 * validate at `/api/page` and vice versa. The image proxy's content-type
 * allowlist is what stops it returning a page — reusing its signatures here
 * would hand back exactly the HTML that allowlist refuses to serve.
 */
function sign(url: string, key: string): string {
  return createHmac("sha256", key).update(`page\u0000${url}`, "utf8").digest("hex");
}

/** `/api/page?u=…&s=…` for an absolute address, or null if it cannot be signed. */
export function signPageUrl(absolute: string): string | null {
  const key = secret();
  if (key === null) return null;

  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const href = url.href;
  return `/api/page?${PAGE_URL_PARAM}=${encodeURIComponent(href)}&${PAGE_SIG_PARAM}=${sign(href, key)}`;
}

/**
 * Whether a signature matches, in constant time.
 *
 * `a === b` on strings returns as soon as two bytes differ, so the time taken
 * reveals how long a correct prefix was. Both sides are already fixed-width
 * hex, and the length is compared through `timingSafeEqual`'s own requirement
 * rather than by us.
 */
export function pageSignatureValid(url: string, signature: string): boolean {
  const key = secret();
  if (key === null) return false;

  const expected = Buffer.from(sign(url, key), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length) return false;
  return timingSafeEqual(expected, given);
}

/**
 * Makes a fetched page safe to serve from our origin, and able to find its
 * own assets.
 *
 * `<base>` IS THE WHOLE REASON THIS IS CHEAP. Their stylesheets, fonts and
 * images are relative (`/_next/static/css/…`), and served from our origin they
 * would resolve against US and 404 — a page with no styling, which is the one
 * thing this view exists to provide. One injected `<base href>` sends every
 * relative URL back to the publisher.
 *
 * It is injected as the FIRST thing in `<head>`, because `<base>` only affects
 * elements after it.
 *
 * SCRIPTS GO, as the third of three layers (see this file's header). Removed
 * rather than neutered: a `<script>` kept as text is markup a later change
 * might start trusting.
 */
export function prepareForFrame(html: string, pageUrl: string): string {
  const withoutScripts = stripScripts(html);

  const base = `<base href="${escapeAttribute(pageUrl)}">`;

  // After `<head>` where there is one; failing that, at the very start, which
  // the parser hoists into the head it synthesises.
  const headOpen = /<head\b[^>]*>/i.exec(withoutScripts);
  if (headOpen !== null) {
    const at = headOpen.index + headOpen[0].length;
    return withoutScripts.slice(0, at) + base + withoutScripts.slice(at);
  }
  return base + withoutScripts;
}

/**
 * Removes `<script>` and `<noscript>`, REPEATEDLY, until nothing changes.
 *
 * WHY A LOOP AND NOT ONE PASS — a measured hole, not a hypothetical one.
 *
 * `String.replace` with `/g` builds its result in a single left-to-right scan
 * and never re-reads what it has already written. So a tag split across
 * another tag reassembles behind the scanner:
 *
 *   in   <p>a</p><scr<script></script>ipt>alert(1)</script><p>tail</p>
 *   pass the inner <script></script> matches and is removed
 *   out  <p>a</p><script>alert(1)</script><p>tail</p>
 *                 ^^^^^^^^ built by the stripper, from <scr + ipt>
 *
 * The old code then ran `/<script\b[\s\S]*$/` over that and did stop the
 * script — by deleting `<p>tail</p>` and everything else to the end of the
 * document. Safe and wrong: a page with this shape in the middle silently lost
 * its second half, and nobody would have connected the two.
 *
 * Looping removes the reassembled tag as a tag. The bound is what makes it
 * terminate: every pass that changes anything removes at least one `<script`,
 * and `PASSES` caps a pathological document regardless.
 *
 * THE FINAL CUT STAYS, for the shape a loop cannot help with: a `<script>`
 * with no closing tag. A real parser treats the rest of the file as script
 * source, so cutting there discards nothing a browser would have rendered.
 *
 * None of this is the defence the route rests on — `script-src 'none'` and the
 * sandbox are, and both hold whatever this function returns. It is the third
 * layer precisely because string surgery on HTML is where the bugs live.
 */
function stripScripts(html: string): string {
  const PASSES = 20;
  let out = html;
  for (let pass = 0; pass < PASSES; pass += 1) {
    const next = out
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, "");
    if (next === out) break;
    out = next;
  }
  out = out.replace(/<script\b[\s\S]*$/i, "");

  /*
   * `<link rel="preload" as="script">` GOES TOO, and not for safety — a
   * preload hint cannot execute anything, and the CSP refuses it regardless.
   *
   * It is noise with a cost. Next.js emits one per chunk, so a framed page
   * made seven requests to the publisher for JavaScript that could never run,
   * and logged seven red CSP violations in the reader's console — measured on
   * joshwcomeau.com/animation/css-vs-javascript/. Anyone opening devtools
   * would reasonably read that as the view being broken.
   *
   * Only `as="script"`: the preloads for fonts and stylesheets are exactly the
   * ones worth keeping, because they are what this view exists to show.
   */
  return out.replace(/<link\b[^>]*\bas=["']?script["']?[^>]*>/gi, "");
}

/** Quotes a URL for an attribute. The address came from a feed, not from us. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
