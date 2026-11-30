"use client";

import { useEffect, useState } from "react";

/*
 * The publisher's own page, with their styles, in the reading pane — and
 * Cadence's cleaned version when that cannot be had.
 *
 * NO TOGGLE. This chose between the two with a Reader/Original pair of
 * buttons, which asked the reader a question they have no way to answer: which
 * one works for this article is a fact about a fetch, not a preference. So it
 * tries the publisher's page and falls back on its own, and the reader is never
 * shown a button that does nothing.
 *
 * WHAT "CANNOT BE HAD" MEANS, concretely — each one lands on the reader body:
 *
 *   NO SIGNED ADDRESS. `CADENCE_IMG_SECRET` is unset, or the article's URL is
 *   not http(s). Decided on the SERVER, so these articles never flicker: `src`
 *   arrives null and the reader body is the first thing painted.
 *
 *   THE PROXY REFUSED. `/api/page` answers 403 (the guard), 415 (not HTML) or
 *   502 (the publisher failed), all with an empty body — so the frame loads a
 *   document with nothing in it. That is the test below.
 *
 *   IT NEVER ARRIVED. `PROBE_MS`, because the route's own budget is 25 s and
 *   nobody should watch a placeholder for that long when a perfectly good copy
 *   of the article is already in the browser.
 *
 * WHAT IT COSTS, and this one is worth being plain about because it is now the
 * DEFAULT rather than something a reader opted into per article: the framed
 * page fetches its own images, fonts and stylesheets straight from the
 * publisher, so the reader's IP reaches them directly. The image proxy, which
 * exists precisely to prevent that in the reader body, is bypassed for every
 * article that frames successfully. `referrerPolicy="no-referrer"` removes the
 * one thing we can remove — which page they came from.
 *
 * `sandbox="allow-same-origin"` AND NOTHING ELSE. Same-origin so the height can
 * be read (see `fitToContent`); no `allow-scripts`, so nothing in the document
 * runs. Josh Comeau's interactive CSS demos therefore sit inert, which is a
 * real loss and still the right default — an article view is not a reason to
 * execute a third party's JavaScript inside a signed-in app. The route also
 * serves `script-src 'none'` and strips `<script>` server-side; scripting is
 * off by three independent mechanisms, documented in `lib/extract/page-proxy.ts`.
 */

/** Never shrink the frame below this, however little content reports. */
const MIN_FRAME_PX = 384;

/**
 * How long to wait for the publisher's page before showing ours instead.
 *
 * NOT the route's budget, which is `FETCH_TOTAL_MS` (25 s). That is how long
 * the SERVER is willing to wait for a publisher; this is how long a READER
 * should look at a placeholder while holding a complete copy of the article.
 * Six seconds is long enough for a heavy page over a slow link and short
 * enough that a dead publisher is not an outage in the pane.
 */
const PROBE_MS = 6_000;

/*
 * Sizes the frame to the HEIGHT OF ITS CONTENT, which is the point of serving
 * the page through `/api/page` at all.
 *
 * A cross-origin frame cannot be measured — `contentDocument` throws a
 * `SecurityError` — so framing the publisher directly leaves only a fixed box
 * with its own scrollbar. Measured on three real pages at this width:
 * 22,231px, 25,708px and 900px. No fixed height is right for that spread, and
 * nothing in CSS can discover it: `height: 100%` resolves against the
 * CONTAINER, so it fills the pane and scrolls inside, which is the box again.
 *
 * Through our own origin the document is ours to read, so the frame becomes as
 * tall as the page and the PANE does the scrolling. One scrollbar, and the
 * reader's header scrolls away with the article.
 */
const fitToContent = (frame: HTMLIFrameElement | null) => {
  if (frame === null) return;

  let observer: ResizeObserver | null = null;

  /*
   * THE CONVERGENCE STATE LIVES OUT HERE, NOT IN `measure` — which is the
   * whole correctness argument, and it was wrong first time round.
   *
   * `last` started at -1 inside `measure`, so the `PASSES` cap below only
   * bounded ONE call. But setting the height makes the document relayout,
   * which resizes `body`, which fires the observer, which calls `measure`
   * again with a fresh budget. For a page whose reported height is its
   * viewport PLUS A CONSTANT — `body { height: 100% }` with padding, a `100vh`
   * hero — that is an unbounded ratchet: eight passes up, observer, eight
   * more, forever, and the frame grows without limit.
   *
   * `applied` persisting across calls is what closes it: a tick that computes
   * the height already set stops immediately. `writes` is the backstop for a
   * page that never reaches a fixed point at all — content that legitimately
   * arrives late (images, fonts) costs a handful of writes, so a budget this
   * size cannot be spent by honest growth, and when it IS spent the observer
   * is disconnected so we stop reacting rather than keep ratcheting.
   */
  let applied = -1;
  let writes = 0;
  const MAX_WRITES = 40;

  const measure = () => {
    /*
     * `contentDocument` IS NULL UNTIL IT LOADS, and would THROW if the frame
     * were ever pointed at another origin again. Guarded rather than assumed,
     * so a future change back to a publisher URL degrades to the minimum
     * height instead of breaking the pane.
     */
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      return;
    }
    if (doc === null) return;

    /*
     * SETTLED OVER A FEW FRAMES, because one pass cannot converge.
     *
     * The frame's viewport IS its height, so the document relayouts every time
     * this changes it — and a page whose content depends on viewport height
     * (`100vh` sections, a sticky footer, collapsed margins on the root) then
     * reports a different `scrollHeight`. Measured on joshwcomeau.com: one
     * pass settled at 20,808px against 22,291px of content and stayed there, a
     * constant 1,483px short, because the growth it caused was never read
     * back.
     *
     * So it re-measures until the number stops moving, capped at `PASSES`. The
     * cap is the important part: a page whose height genuinely depends on its
     * own height has no fixed point, and without a bound this is an infinite
     * reflow loop in the reader's browser.
     */
    const PASSES = 8;
    for (let pass = 0; pass < PASSES; pass += 1) {
      const height = Math.max(
        doc.documentElement.scrollHeight,
        doc.body?.scrollHeight ?? 0,
        MIN_FRAME_PX,
      );
      // Already there: settled, and nothing to write.
      if (height === applied) break;
      if (writes >= MAX_WRITES) {
        // This page has no fixed point. Stop measuring it rather than growing
        // the frame forever; the last height stands.
        observer?.disconnect();
        observer = null;
        break;
      }
      applied = height;
      writes += 1;
      frame.style.height = `${height}px`;
    }

    /*
     * OBSERVING `body`, NOT `documentElement` — which was the first version
     * and silently did nothing useful.
     *
     * `documentElement`'s box is the frame's VIEWPORT, and the frame's
     * viewport is the thing this function sets. So it only ever changed when
     * we changed it: content arriving later (images, fonts, a late stylesheet)
     * grew `scrollHeight` without changing the observed box, no callback
     * fired, and the frame froze 1,483px short of the page — measured against
     * joshwcomeau.com's 22,291px article.
     *
     * `body`'s box grows with the content, which is the signal wanted.
     */
    if (observer === null && doc.body !== null) {
      observer = new ResizeObserver(measure);
      observer.observe(doc.body);
    }
  };

  frame.addEventListener("load", measure);
  measure();

  return () => {
    frame.removeEventListener("load", measure);
    observer?.disconnect();
  };
};

/**
 * Whether the frame holds a page worth showing.
 *
 * EVERY REFUSAL FROM `/api/page` HAS AN EMPTY BODY — that is deliberate on the
 * route's side, which says nothing about why it refused — so "the document has
 * nothing in it" covers 403, 415, 502 and 503 together without this needing to
 * know the status, which a frame will not tell us anyway.
 *
 * Reading `contentDocument` is only possible because the page comes through our
 * own origin; the `try` is for the case where it does not.
 */
function framedSomething(frame: HTMLIFrameElement): boolean {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    return false;
  }
  const body = doc?.body ?? null;
  if (body === null) return false;
  return body.childElementCount > 0 || (body.textContent ?? "").trim() !== "";
}

type View = "probing" | "original" | "reader";

export function OriginalView({
  articleId,
  src,
  children,
}: {
  articleId: number;
  /** The signed `/api/page` address, or null when it cannot be built. */
  src: string | null;
  children: React.ReactNode;
}) {
  const [view, setView] = useState<View>(src === null ? "reader" : "probing");

  /*
   * Reset when the reader moves to another article — adjusted during render
   * rather than in an effect, so the new article never paints inside the old
   * one's frame. (The same pattern as `pane-swap.tsx`; an effect would commit
   * the wrong view for a frame first.)
   */
  const [shownFor, setShownFor] = useState(articleId);
  if (shownFor !== articleId) {
    setShownFor(articleId);
    setView(src === null ? "reader" : "probing");
  }

  // The giving-up timer. Cleared on every change of article or view, so a
  // frame that arrived does not get torn down by an earlier article's clock.
  useEffect(() => {
    if (view !== "probing") return;
    const timer = setTimeout(() => setView("reader"), PROBE_MS);
    return () => clearTimeout(timer);
  }, [view, articleId]);

  return (
    <>
      {/*
       * THE READER BODY STAYS MOUNTED, HIDDEN — it is not an either/or, and
       * making it one was a bug.
       *
       * `children` holds `FullText`, which is what TRIGGERS §6.5 extraction:
       * it fires in an effect on mount when the feed sent a teaser. Rendered
       * only in `reader` view, that effect never ran for any article that
       * framed successfully — so a teaser feed stayed a teaser permanently,
       * and if the publisher later stopped framing, the fallback showed the
       * teaser it had never replaced.
       *
       * `hidden` is `display: none`, and effects run for hidden subtrees, so
       * extraction starts on open either way. It costs no image traffic: the
       * sanitiser puts `loading="lazy"` on every image, and a `display: none`
       * subtree never enters the viewport, so none of them are fetched.
       */}
      <div className={view === "reader" ? "gap-md grid max-w-[44rem]" : "hidden"}>{children}</div>

      {view !== "reader" && (
        <Frame
          articleId={articleId}
          src={src}
          probing={view === "probing"}
          onVerdict={(framed) => setView(framed ? "original" : "reader")}
        />
      )}
    </>
  );
}

/**
 * The publisher's page itself.
 *
 * Its own component so that leaving `reader` view UNMOUNTS it, which is what
 * cancels an in-flight proxy fetch. Kept mounted and merely hidden, a page we
 * had already given up on would go on downloading.
 */
function Frame({
  articleId,
  src,
  probing,
  onVerdict,
}: {
  articleId: number;
  src: string | null;
  probing: boolean;
  /** Called once the frame has loaded, with whether it holds a real page. */
  onVerdict: (framed: boolean) => void;
}) {
  return (
    /*
     * FULL-BLEED AND BORDERLESS, and sized by `fitToContent` rather than by
     * CSS. No clipping wrapper: with the frame as tall as its content there is
     * no inner scrollbar to hide.
     *
     * `relative` only so the placeholder can cover it. The frame is laid out
     * and loading underneath the whole time, which is what lets it measure
     * itself at the real pane width instead of measuring once revealed.
     */
    <div className="-mx-2xl relative w-[calc(100%+var(--spacing-2xl)*2)]">
      <iframe
        // Keyed so switching articles loads the new page rather than leaving
        // the previous one on screen while it navigates.
        key={articleId}
        ref={fitToContent}
        src={src ?? undefined}
        title="The publisher's own page"
        onLoad={(event) => onVerdict(framedSomething(event.currentTarget))}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        className="bg-paper block min-h-[24rem] w-full border-0"
      />

      {probing && <Placeholder />}
    </div>
  );
}

/**
 * What covers the frame until the publisher's page is known to have arrived.
 *
 * ON TOP, not instead of. The frame has to be in the layout to measure itself,
 * and it has to be loading for there to be anything to measure — so this is an
 * overlay rather than a branch, and the swap at the end reveals a page that has
 * already finished sizing itself.
 *
 * THE MEASURE, not the full bleed: what lands here on a failure is Cadence's
 * own 44rem column of prose, so the placeholder promises that shape rather than
 * a page-wide one it might not deliver.
 */
function Placeholder() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      aria-label="Loading the article"
      className="bg-paper px-2xl absolute inset-0"
    >
      <div className="gap-md grid max-w-[44rem]" aria-hidden="true">
        {[
          ["100%", "97%", "99%", "64%"],
          ["100%", "95%", "41%"],
          ["100%", "98%", "93%", "72%"],
        ].map((lines, p) => (
          <div key={p} className="gap-2xs grid">
            {lines.map((width, i) => (
              <div
                key={i}
                style={{ width }}
                className="bg-paper-3 h-4 animate-pulse rounded-[2px]"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
