import { describe, expect, it } from "vitest";

import { prepareForFrame } from "./page-proxy";

/*
 * What this suite is for: `/api/page` serves a THIRD PARTY'S HTML FROM OUR OWN
 * ORIGIN, which is the single thing `sanitize.ts` exists to prevent, and since
 * the Reader/Original toggle went away it does so for every article that frames
 * successfully rather than on request.
 *
 * `prepareForFrame` is the third of the route's three defences and the only one
 * a bug can live in — `script-src 'none'` on the response and a sandbox without
 * `allow-scripts` both hold whatever this function returns. It is tested anyway,
 * and tested adversarially, for one reason: it is the layer whose correctness
 * depends on string surgery over HTML, and this project's own history here is
 * four regexes that each looked right.
 *
 * ASSERTED ON THE PARSED RESULT, not on the string, for the reason
 * `sanitize.test.ts` gives at length: `not.toContain("<script")` passes for
 * `<SCRIPT>` and for markup that reassembles into one. Each case parses the
 * output and asks the DOM what is in it.
 */

const PAGE = "https://www.joshwcomeau.com/css/interop-2027/";

function parsed(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return {
    scripts: doc.querySelectorAll("script").length,
    text: (doc.body.textContent ?? "").replace(/\s+/g, " ").trim(),
    tags: [...doc.body.querySelectorAll("*")].map((el) => el.tagName.toLowerCase()),
    baseHref: doc.querySelector("base")?.getAttribute("href") ?? null,
  };
}

describe("prepareForFrame removes script", () => {
  it("removes an ordinary script and keeps the prose around it", () => {
    const out = parsed(prepareForFrame("<p>before</p><script>alert(1)</script><p>after</p>", PAGE));
    expect(out.scripts).toBe(0);
    expect(out.text).toBe("beforeafter");
  });

  /*
   * THE CASE THAT FOUND A REAL BUG, and the reason this file exists.
   *
   * `replace` with `/g` scans once and never re-reads its own output, so
   * removing the INNER `<script></script>` joined `<scr` to `ipt>` and WROTE A
   * NEW `<script>` behind the scanner. The old implementation's trailing
   * `/<script\b[\s\S]*$/` then stopped it from executing — by deleting the rest
   * of the document, so `after` vanished too. Safe and silently destructive.
   *
   * Both halves are asserted: no script, AND the tail still there.
   */
  it("removes a script that the stripping itself reassembles, without eating the page", () => {
    const out = parsed(
      prepareForFrame("<p>before</p><scr<script></script>ipt>alert(1)</script><p>after</p>", PAGE),
    );
    expect(out.scripts).toBe(0);
    expect(out.text).toBe("beforeafter");
  });

  /*
   * An unclosed `<script>` is the shape no amount of looping helps with: a real
   * parser reads the rest of the file as script source, so the only correct
   * answer is to cut there. Nothing after it was ever going to render.
   */
  it("cuts an unclosed script and everything a parser would have swallowed", () => {
    const out = parsed(prepareForFrame("<p>before</p><script>alert(1)", PAGE));
    expect(out.scripts).toBe(0);
    expect(out.text).toBe("before");
  });

  it("is case- and whitespace-insensitive in both tags", () => {
    const out = parsed(
      prepareForFrame("<p>a</p><ScRiPt\n type='x'>alert(1)</script\t ><p>b</p>", PAGE),
    );
    expect(out.scripts).toBe(0);
    expect(out.text).toBe("ab");
  });

  it("removes an external script with no body of its own", () => {
    const out = parsed(prepareForFrame('<p>a</p><script src="/evil.js"></script><p>b</p>', PAGE));
    expect(out.scripts).toBe(0);
    expect(out.text).toBe("ab");
  });

  /*
   * `<noscript>` goes too, and not for safety: with scripting disabled by the
   * sandbox the browser RENDERS its contents, so leaving it in shows every
   * "please enable JavaScript" banner on the page.
   */
  it("removes noscript, whose contents would otherwise render", () => {
    const out = parsed(
      prepareForFrame("<p>a</p><noscript>Enable JavaScript</noscript><p>b</p>", PAGE),
    );
    expect(out.text).toBe("ab");
  });

  /*
   * A tag that merely LOOKS like a script start is not one. `<scriptish>` is a
   * custom element; `\b` is what distinguishes them, and a stripper that
   * dropped it would delete arbitrary markup to the end of the document.
   */
  it("leaves a tag whose name only starts with script", () => {
    const out = parsed(prepareForFrame("<p>a</p><scriptish>keep</scriptish><p>b</p>", PAGE));
    expect(out.text).toBe("akeepb");
    expect(out.tags).toContain("scriptish");
  });

  it("terminates on a deeply nested pile of split tags", () => {
    // 200 layers: well past the pass cap, so this asserts it RETURNS rather
    // than that it cleans. Whatever survives is held by `script-src 'none'`;
    // an unbounded loop here would hang the route instead.
    const payload = "<scr".repeat(200) + "<script></script>" + "ipt>".repeat(200);
    expect(() => prepareForFrame(payload, PAGE)).not.toThrow();
  });
});

describe("prepareForFrame removes script preloads", () => {
  /*
   * Seven of these per page on a Next.js site. They cannot execute and the CSP
   * blocks them anyway — but each is a wasted request to the publisher and a
   * red console error that reads like the view is broken.
   */
  it("drops a script preload", () => {
    const out = prepareForFrame(
      '<head><link rel="preload" as="script" href="/a.js"/></head><body><p>a</p></body>',
      PAGE,
    );
    expect(out).not.toContain("a.js");
    expect(parsed(out).text).toBe("a");
  });

  it("keeps font and stylesheet preloads, which are the point of this view", () => {
    const out = prepareForFrame(
      '<head><link rel="preload" as="font" href="/f.woff2"/>' +
        '<link rel="stylesheet" href="/s.css"/></head><body><p>a</p></body>',
      PAGE,
    );
    expect(out).toContain("f.woff2");
    expect(out).toContain("s.css");
  });
});

describe("prepareForFrame injects base", () => {
  /*
   * `<base>` IS THE WHOLE REASON THE PROXY IS CHEAP: served from our origin,
   * the publisher's relative `/_next/static/css/…` would resolve against US and
   * 404 — a page with no styling, which is the one thing this view exists for.
   */
  it("points relative assets back at the publisher", () => {
    expect(parsed(prepareForFrame("<head></head><body><p>a</p></body>", PAGE)).baseHref).toBe(PAGE);
  });

  it("injects into a head that carries attributes", () => {
    const out = prepareForFrame('<html><head lang="en"><title>t</title></head>', PAGE);
    // FIRST in the head, because `<base>` only affects elements after it: a
    // stylesheet declared above it still resolves against our origin.
    expect(out).toContain(`<head lang="en"><base href="${PAGE}">`);
  });

  it("injects at the start when there is no head to inject into", () => {
    expect(parsed(prepareForFrame("<p>a</p>", PAGE)).baseHref).toBe(PAGE);
  });

  /*
   * The address came from a publisher's feed, so it is untrusted input being
   * written into an attribute. A bare `"` would end the attribute and let the
   * rest become markup in a document on OUR origin.
   */
  it("escapes an address trying to break out of the attribute", () => {
    const hostile = 'https://evil.test/a"><img src=x onerror=alert(1)>';
    const out = parsed(prepareForFrame("<p>a</p>", hostile));
    expect(out.tags).not.toContain("img");
    expect(out.baseHref).toBe(hostile);
  });
});
