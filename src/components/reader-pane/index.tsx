import { ExternalLink } from "lucide-react";

import { Button } from "@/components/ui/button";

import { needsExtraction } from "@/lib/extract/readability";
import { signPageUrl } from "@/lib/extract/page-proxy";

import { ArticleActions } from "./article-actions";
import { FullText } from "./full-text";
import { OriginalView } from "./original-view";
import { readingMinutes, stamp } from "./format";
import { NORM_VERSION } from "@/lib/ingest/canonical-url";
import { joinSetAside, redlineUrl } from "@/lib/ingest/url-redline";
import { otherFeedCount, type Article } from "@/lib/types";

/*
 * The reading pane.
 *
 * THE READING PANE DOES NOT ANIMATE (Appendix E). Its only job is to be read,
 * and text that fades in is text you cannot start reading yet. No Motion
 * imports belong in this file.
 */

// `stamp` and `readingMinutes` live in `./format` so the client component that
// paints this header on click can use the SAME two functions — see the note
// there, and `pane-swap.tsx`.

/**
 * The arrivals proof: every address this article came in under, collapsing to
 * one key.
 *
 * The design's signature element, and the screen a reader consults when they
 * doubt the unread count — so the redlines are COMPUTED from the same rules
 * `canonicalUrl` applies rather than written out. See `url-redline.ts`.
 */
function ArrivalsProof({
  article,
  feedTitleOf,
}: {
  article: Article;
  feedTitleOf: (id: number) => string;
}) {
  if (!article.arrivals || article.arrivals.length < 2) return null;

  const others = otherFeedCount(article);
  /*
   * The key can be null — `canonicalUrl` refuses an address it cannot key.
   * Rendering it unguarded under the claim "The same key N times" would print
   * an empty line where the proof should be, on the one screen a reader opens
   * when they doubt the count. Fall back to the address, as the footer does.
   */
  const key = redlineUrl(article.arrivals[0].url).key ?? article.arrivals[0].url;

  return (
    <details open className="my-xs px-lg pt-md pb-lg bg-paper-hi shadow-[var(--shadow-sheet)]">
      <summary className="gap-xs text-ink flex cursor-pointer list-none items-center text-sm font-medium">
        Also in {others} {others === 1 ? "feed" : "feeds"}: one row, {article.arrivals.length}{" "}
        arrivals
      </summary>

      <ol
        aria-label="Every address this article arrived under"
        className="mt-md border-ink m-0 grid list-none border-t p-0"
      >
        {article.arrivals.map((arrival) => {
          const redline = redlineUrl(arrival.url);
          return (
            <li
              key={`${arrival.feedId}-${arrival.url}`}
              className="border-rule pl-xl py-sm gap-3xs before:bg-accent after:bg-accent relative grid border-b before:absolute before:top-[1.85rem] before:left-0 before:h-px before:w-md before:content-[''] after:absolute after:inset-y-0 after:left-0 after:w-px after:content-['']"
            >
              <p className="gap-sm num flex flex-wrap justify-between text-sm">
                <span className="text-ink font-medium">{feedTitleOf(arrival.feedId)}</span>
                <span className="text-muted">
                  Arrived {stamp(arrival.at)}
                  {arrival.how === "first" ? ", first: this row" : ", matched by address"}
                </span>
              </p>
              <p className="text-sm break-words">
                {redline.parts.map((part, i) =>
                  part.kept ? (
                    <span key={i}>{part.text}</span>
                  ) : (
                    <del key={i} className="text-muted decoration-accent line-through decoration-2">
                      {part.text}
                    </del>
                  ),
                )}
              </p>
              {redline.setAside.length > 0 && (
                <p className="text-muted text-xs font-medium">
                  Set aside: {joinSetAside(redline.setAside)}
                </p>
              )}
            </li>
          );
        })}

        <li className="pl-xl py-sm gap-3xs before:bg-accent after:bg-accent relative grid before:absolute before:top-[1.85rem] before:left-0 before:h-px before:w-lg before:content-[''] after:absolute after:top-0 after:left-0 after:h-[1.85rem] after:w-px after:content-['']">
          <p className="gap-sm num flex flex-wrap justify-between text-sm">
            <span className="text-ink font-medium">Address key</span>
            <span className="text-muted">rules v{NORM_VERSION}</span>
          </p>
          <p className="text-ink text-sm font-medium break-words">{key}</p>
          <p className="text-muted text-xs font-medium">
            The same key {article.arrivals.length} times, so one row and one unread.
          </p>
        </li>
      </ol>
    </details>
  );
}

/** The revision redline: what changed, with read state untouched (§6.2). */
function RevisionNote({ article }: { article: Article }) {
  if (!article.revisedAt) return null;

  return (
    <div className="px-lg py-md bg-paper-2">
      <p className="text-ink text-sm font-medium">Revised {stamp(article.revisedAt)}</p>
      {article.revision && (
        <p className="mt-sm text-ink-2 max-w-[66ch] leading-[1.7]">
          {article.revision.map((span, i) =>
            typeof span === "string" ? (
              <span key={i}>{span}</span>
            ) : "del" in span ? (
              <del key={i} className="text-muted decoration-accent line-through decoration-2">
                {span.del}
              </del>
            ) : (
              <ins
                key={i}
                className="text-ink decoration-accent underline decoration-2 underline-offset-[0.22em]"
              >
                {span.ins}
              </ins>
            ),
          )}
        </p>
      )}
      {/*
       * ALWAYS THE SAME SENTENCE NOW. The other branch said "You had read it
       * at …" for an article a feed had opted to put back in unread — the
       * per-subscription `resurface_on_revision`, removed along with the
       * `was_read_at` column it was the only reader of.
       */}
      <p className="mt-xs text-muted text-sm">It stayed read: an edit is not a re-publication.</p>
    </div>
  );
}

/** The honest degraded states for a teaser feed (§6.5). */
function ExtractNote({ article }: { article: Article }) {
  const copy: Partial<Record<Article["extractStatus"], string>> = {
    thin: "The publisher likely gates the full text. This is what the feed sent.",
    blocked: "The publisher's host refused the fetch. This is what the feed sent.",
    failed: "The full text could not be read from the page. This is what the feed sent.",
    none: "This feed sends a summary. Open it to fetch the full text.",
  };
  const text = copy[article.extractStatus];
  if (!text) return null;

  /*
   * The "nothing was sent" half is GONE, because extraction landed at M13 and
   * the sentence would now be false. `none` no longer means "this cannot
   * happen yet" — it means nobody has opened this article before, and the copy
   * above says so.
   */
  return (
    <div className="border-rule bg-paper-hi px-lg py-md text-ink-2 border text-sm">{text}</div>
  );
}

export function ReaderPane({
  article,
  feedTitleOf,
  articleFeedTitle,
}: {
  article: Article | null;
  /** A FEED's name, for the arrivals panel, which already has real feed ids. */
  feedTitleOf: (feedId: number) => string;
  /**
   * An ARTICLE's label, which is not its owning feed's name.
   *
   * Rung 2 is global, so an article can be open because a feed the reader
   * follows delivered it while `articles.feed_id` names one they do not. See
   * `lib/article-feed.ts`.
   */
  articleFeedTitle: (article: Article) => string;
}) {
  if (!article) {
    return (
      <div className="px-2xl pt-xl pb-3xl hidden min-w-0 lg:block">
        <div className="gap-xs text-ink-2 grid min-h-[60%] place-content-center text-center">
          <p>Nothing open.</p>
          <p className="text-muted text-sm">Show all articles to read older ones.</p>
        </div>
      </div>
    );
  }

  return (
    <article className="px-2xl pt-xl pb-3xl hidden h-full min-w-0 overflow-y-auto lg:block">
      {/*
       * THE 44rem READING MEASURE MOVED INWARD, off this wrapper and onto the
       * things that want it. The publisher's own page in "Original" is a whole
       * page, not a column of prose — capped at 44rem it rendered as a narrow
       * strip with their layout squeezed inside it. The header and the footer
       * below still take the measure, because those are Cadence's text.
       */}
      <div className="gap-md grid">
        <div className="gap-md grid max-w-[44rem]">
          <p className="text-sm font-medium">{articleFeedTitle(article)}</p>
          <h1 className="text-5xl leading-[1.02]">{article.title}</h1>

          <p className="gap-2xs gap-x-md text-ink-2 num flex flex-wrap text-sm">
            <span>
              {article.author ? `By ${article.author}, ` : ""}published {stamp(article.publishedAt)}
            </span>
            <span className="text-muted">{readingMinutes(article.words)} min read</span>
          </p>

          <div className="gap-xs pb-md border-rule flex flex-wrap border-b">
            {/*
             * KEYED ON THE ARTICLE, so switching articles remounts this and
             * drops both the error message and any optimistic guess. Without it
             * a failure from one article hangs under the buttons of the next.
             */}
            <ArticleActions
              key={article.id}
              articleId={article.id}
              saved={article.savedAt !== null}
              read={article.readAt !== null}
            />
            <Button asChild variant="outline" size="sm">
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                Open original
              </a>
            </Button>
          </div>
        </div>

        {/*
         * THE VIEW SWITCH WRAPS THE READER'S OWN CONTENT, not the header.
         *
         * The feed name, headline, byline and buttons stay on screen whichever
         * view wins: they are Cadence's facts about the article, and Mark read
         * in particular has to remain reachable because the framed page cannot
         * mark itself read. What swaps is everything below — the §6.2/§6.5
         * notices and the body — because those are the Reader view.
         *
         * THE ADDRESS IS SIGNED HERE, on the server, which is why an article
         * with no usable one never flickers: `src` is null in the first paint
         * and the reader body is what gets painted. Signing is an HMAC and
         * nothing else — no fetch, no name resolution — so it costs the same
         * for every article whether or not the frame is ever used.
         *
         * NOT GUARDED HERE, deliberately. `guardUrl` resolves a hostname, and
         * doing that on every article render would add a DNS round trip to the
         * pane for a check `/api/page` has to repeat anyway: a signature is
         * replayable and a name can start resolving somewhere else after it was
         * issued, so the route's guard is the load-bearing one. A signature for
         * an address the guard will refuse is a signature for a 403.
         */}
        <OriginalView articleId={article.id} src={signPageUrl(article.url)}>
          <ArrivalsProof article={article} feedTitleOf={feedTitleOf} />
          <RevisionNote article={article} />
          <ExtractNote article={article} />

          {article.body === "" ? null : (
            /*
             * `dangerouslySetInnerHTML`, and the name is the right amount of
             * alarming — so here is the argument for it.
             *
             * `Article.body` is SANITISED HTML. It is cleaned in `db/map.ts`, at
             * the data boundary, against §6.5's allowlist: the client never
             * receives markup it then has to remember to clean, which is the
             * failure mode this would otherwise invite. `sanitize.test.ts` is
             * what stands behind this line.
             *
             * The alternative was the `BodyBlock[]` tree this replaced —
             * `{p} | {h} | {li[]}` rendered as elements. It was safe by
             * construction and could not carry an `img`, a link, a blockquote, a
             * code block or a table, which is most of what an article is. One
             * paragraph holding a whole document, escaped by React, is what a
             * reader actually saw.
             *
             * STYLED FROM `globals.css` rather than with classes, because there
             * are no elements here to put classes on.
             */
            <div
              className="article-body text-ink-2 text-[length:var(--text-read)] leading-[1.7]"
              dangerouslySetInnerHTML={{ __html: article.body }}
            />
          )}

          {/*
           * The full text, fetched on open when the feed sent a teaser (§6.5).
           *
           * BELOW the feed's body rather than replacing it, because the feed's
           * version is already on screen and swapping it out under the reader
           * mid-read would move the text they are looking at. On the next load
           * the server serves the stored extraction and this renders nothing.
           */}
          <FullText
            /*
             * KEYED, like `ArticleActions` above and for the same reason: this
             * pane is reached by changing a search param, so React keeps the
             * component mounted across articles. Unkeyed, the `started` ref
             * stayed true and the previous article's state stayed on screen —
             * the reader would see the LAST article's full text under the new
             * one's headline, and the new one would never be extracted.
             */
            key={article.id}
            articleId={article.id}
            needed={needsExtraction(article.body)}
            attempted={article.extractStatus !== "none"}
          />

          {/*
           * INSIDE THE VIEW SWITCH, so it is absent in "Original".
           *
           * It names where the text came from, which is worth saying when you
           * are reading Cadence's extracted copy and tautological when you are
           * looking at the publisher's own page — "Open original" is already in
           * the header. It was also the last thing under the frame, so moving
           * it in hands that height back and the frame fills the pane.
           */}
          <p className="pt-md border-rule text-muted max-w-[44rem] border-t text-sm">
            From{" "}
            <a href={article.url} target="_blank" rel="noopener noreferrer" className="break-words">
              {redlineUrl(article.url).key ?? article.url}
            </a>
          </p>
        </OriginalView>
      </div>
    </article>
  );
}
