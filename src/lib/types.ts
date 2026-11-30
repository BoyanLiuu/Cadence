/*
 * The vocabulary of the whole app.
 *
 * Names follow ARCHITECTURE Appendix D, camel-cased. Where the prototype's
 * sample data used a shorter name (`extract` for `extract_status`), the
 * architecture's name wins — the fixtures are what gets renamed, not the
 * schema, because phase 2 writes the schema and must not have to translate.
 */

// ---------------------------------------------------------------- feeds

/** Appendix D: `feeds.format`. Decided by the root element, never by Content-Type (§6.3). */
export type FeedFormat = "rss2" | "rss1" | "atom" | "json" | "unknown";

/**
 * What `sniff` concluded a body is, from its bytes.
 *
 * Wider than `FeedFormat` by one value: `not_a_feed` means "this is a web
 * page", which carries its own copy and its own terminal feed state (§6.3).
 */
export type Dialect = FeedFormat | "not_a_feed";

/**
 * Appendix D: `feeds.status`.
 *
 * `not_a_feed` is a terminal, *reported* state rather than an error — a 200 with
 * an HTML body is the most common user-visible failure and it must not be a 500
 * (§6.3).
 */
export type FeedStatus = "active" | "backoff" | "dead" | "not_a_feed";

/** Per-subscription full-text policy. `always` takes on crawler obligations (§6.5). */
export type FullTextMode = "off" | "on_demand" | "always";

/** Which rung of the ladder decided an item's identity (§6.1). */
export type MergeRung = "guid" | "url" | "content";

export type FeedError = {
  at: string;
  /**
   * An HTTP status, or a transport outcome a status code cannot express.
   *
   * `too_large` is DISTINCT FROM `parse`, which it used to collapse into.
   *
   * "We could not read it" and "it is bigger than we will fetch" are different
   * facts with different remedies — the second is our limit, not the
   * publisher's fault, and a reader told the wrong one goes looking for a
   * problem at the far end. M14's audit found a real feed in this state.
   */
  code: number | "timeout" | "html" | "parse" | "too_large";
  text: string;
};

/** One poll attempt. The only evidence that dedup works (§6.2, Appendix D). */
export type FetchLogEntry = {
  at: string;
  /** See `FeedError.code`; the same union, from the same column. */
  code: number | "timeout" | "html" | "parse" | "too_large";
  itemsSeen: number;
  itemsNew: number;
  /** Collapses by rung, split so the health screen can show which rung worked. */
  mergedByGuid: number;
  mergedByUrl: number;
  mergedByContent: number;
  revised: number;
  note?: string;
};

/** Today's counters, derived from `fetch_log` since 00:00 UTC. */
export type FeedToday = {
  checks: number;
  n304: number;
  failed: number;
  seen: number;
  new: number;
  mergedByGuid: number;
  mergedByUrl: number;
  mergedByContent: number;
  revised: number;
  /*
   * The guid-trust signal, which the collapse rate CANNOT express.
   *
   * "92 % collapsed by address" has two completely different causes and the
   * reader needs to tell them apart:
   *
   *   the feed is new      rung 1 is not routing yet, so everything legitimately
   *                        matches at rung 2. The publisher is faultless.
   *   the ids churn        the publisher regenerates its guids on every build,
   *                        and rung 1 would insert a duplicate for every item
   *                        if it were trusted.
   *
   * Through `mergedByUrl` alone those are identical. These two say which, and
   * they are the numbers Appendix E's "verify rather than trust" rests on for
   * this column.
   */
  guidAgreed: number;
  guidChurned: number;
};

export type Feed = {
  id: number;
  title: string;
  siteUrl: string;
  feedUrl: string;
  format: FeedFormat;
  status: FeedStatus;
  intervalS: number;
  medianGapS: number | null;
  /** `<ttl>` is a FLOOR, never a ceiling (§6.4). */
  declaredTtlS: number | null;
  unchangedPolls: number;
  consecutiveFailures: number;
  nextFetchAt: string | null;
  lastSuccessAt: string | null;
  lastError: FeedError | null;
  deadAt?: string;
  notFeedAt?: string;
  firstFailureAt?: string;
  /** Failures folded out of a dead feed's visible log. */
  olderFailures?: number;
  /**
   * A learned quirk, not configuration. Once set, rung 1 is skipped for this
   * feed forever (§6.1).
   */
  guidUnstable: boolean;
  guidUnstableSince?: string;
  /** `null` once the feed has proved itself; 0–2 means rung 2 runs as a pre-check (§6.1). */
  cleanPolls: number | null;
  today: FeedToday;
  /** Newest first. */
  log: FetchLogEntry[];
};

/**
 * Appendix D: `folders id, user_id FK, name, position`.
 *
 * A folder is per-user, like a subscription and unlike a feed. `userId` is on
 * the row rather than implied by the query, so a read that forgets to scope is
 * a type the service layer can still catch.
 */
export type Folder = { id: number; userId: string; name: string; position: number };

/**
 * One reader following one feed. Primary key `(userId, feedId)` — the key that
 * makes a feed shared and a following private.
 */
export type Subscription = {
  userId: string;
  feedId: number;
  folderId: number | null;
  customTitle: string | null;
  fullTextMode: FullTextMode;
  subscribedAt: string;
};

/** What the sidebar renders: the subscription, its feed, and a *derived* count. */
export type SubscriptionWithUnread = Subscription & {
  feed: Feed;
  /** `count(*) WHERE read_at IS NULL`. Never a stored column before P2 (§6.2). */
  unread: number;
};

/**
 * What the ARTICLE LIST needs to know about a subscribed feed, and no more.
 *
 * WHY A SECOND, SMALLER SHAPE. The list pane used to wait on
 * `listSubscriptions`, which carries every feed's unread count and today's
 * `fetch_log` counters. Measured against the remote pooler, that read is
 * ~1800 ms — two round trips — while the list's own rows and count are ~1100 ms
 * in one. So clicking page 2 cost 1800 ms, and 700 ms of it was spent waiting
 * for numbers the list never reads: `chooseListState` touches only a feed's
 * status, its next check and its name.
 *
 * A PROJECTION RATHER THAN A WEAKENED `Feed`. The alternative was to hand the
 * list a `Feed` with zeroed counters, which is the one thing this project
 * refuses — §6.2 is explicit that a count which silently reads zero is worse
 * than no count. A type that never had the field cannot leak a wrong one.
 *
 * `title` IS ALREADY RESOLVED here (the reader's own name, falling back to the
 * feed's), because every consumer wanted that and none wanted the two
 * separately.
 */
export type ListFeed = {
  feedId: number;
  folderId: number | null;
  title: string;
  status: FeedStatus;
  nextFetchAt: string | null;
  lastSuccessAt: string | null;
  notFeedAt: string | null;
  /** When the current failure run began to show, for the not-a-feed notice. */
  lastErrorAt: string | null;
};

// ---------------------------------------------------------------- articles

/** Appendix D: `articles.extract_status` (§6.5). */
export type ExtractStatus = "none" | "ok" | "thin" | "blocked" | "failed";

/** One span of a revision redline (§6.2). */
export type RevisionSpan = string | { del: string } | { ins: string };

/**
 * Every address one article arrived under. `article_urls` is one-to-many on
 * purpose: when a URL changes the old hash stays mapped, so a feed still
 * carrying it resolves to the existing row (§6.1).
 */
/** How many OTHER feeds an article arrived through, excluding its own. */
export function otherFeedCount(article: {
  feedId: number;
  arrivals: { feedId: number }[] | null;
}): number {
  if (!article.arrivals) return 0;
  // Distinct feeds, not arrivals. Two arrivals can share a feed — a feed that
  // republished an article at a new address — and "Also in 2 feeds" when it is
  // one feed twice is the kind of wrong count this product cannot afford.
  const others = new Set(article.arrivals.map((a) => a.feedId));
  others.delete(article.feedId);
  return others.size;
}

export type Arrival = {
  feedId: number;
  url: string;
  at: string;
  how: "first" | "url";
};

/**
 * One real-world article, owned by a feed and shared by every subscriber.
 *
 * It has **no owner and no read state** — those live in `user_articles`, which
 * is what makes one fetch serve ten readers. `readAt` and `savedAt` below are
 * the *viewer's* state joined in by the service layer, not columns on the row.
 */
export type Article = {
  id: number;
  feedId: number;
  title: string;
  author: string;
  url: string;
  publishedAt: string;
  fetchedAt: string;
  words: number;
  summary: string;
  /**
   * The article body as SANITISED HTML (§6.5), or `""` when there is none.
   *
   * Was `BodyBlock[]` — `{p} | {h} | {li[]}` — which could not carry `img`,
   * `a`, `blockquote`, `pre`, `table` or `em`, all of which §6.5's allowlist
   * permits and real articles use. A tree narrow enough to be obviously safe
   * cannot carry an article, so the safety boundary is the sanitiser rather
   * than the shape. NOTHING may put unsanitised markup here.
   */
  body: string;
  extractStatus: ExtractStatus;
  /** Set when a rung matched and the body had changed. Does NOT clear `readAt` (§6.2). */
  revisedAt: string | null;
  revisionCount: number;
  revision: RevisionSpan[] | null;
  arrivals: Arrival[] | null;

  // -- the viewer's state, from `user_articles`. A missing row means unread.
  readAt: string | null;
  savedAt: string | null;
};

// ---------------------------------------------------------------- ingest

/**
 * The one shape every format normalises to (§6.3). `parse.ts` is the only
 * format-aware module, which is why swapping the parser is a one-file change.
 *
 * Declared here in M1 and produced in M2. Nothing in phase 1 builds one.
 */
export type RawItem = {
  guid: string | null;
  url: string | null;
  title: string | null;
  author: string | null;
  /** Prefers `published` over `updated`, so an edit does not jump to the top (§6.3). */
  publishedAt: string | null;
  /** Prefers `content:encoded` over `description`, so a teaser does not win (§6.3). */
  contentHtml: string | null;
  summaryHtml: string | null;
  /**
   * This item's own `xml:base`, when it declares one.
   *
   * `xml:base` is legal on any element and it NESTS, so an entry can narrow
   * the feed's base. Carried per item rather than per feed because getting it
   * wrong does not merely break a link: a wrong URL is a wrong `url_hash`,
   * which is rung 2's dedupe key, so the same article arriving through two
   * feeds would fail to collapse and a duplicate would reach the reader.
   *
   * Usually null. Often relative, so it resolves against the feed's base
   * before the item's URL resolves against it (§6.3's chain, nested).
   */
  xmlBase: string | null;
};

/** One `POST /api/cron/poll` run, grouped from `fetch_log` (§6.4). */
/**
 * One run of the poll route, as the health screen shows it.
 *
 * NO DURATION, and that is deliberate rather than missing: `fetch_log` stopped
 * storing one (see the migration that dropped `duration_ms`). A tick's own
 * wall-clock was never in the table — what was there was the longest single
 * HTTP request in it, which is not the tick's duration and not what the button
 * that starts one takes either.
 */
export type Tick = {
  at: string;
  work: { feedId: number; code: FetchLogEntry["code"]; note?: string }[];
};

// ---------------------------------------------------------------- discovery

/** A validated candidate. The discoverer fetches every one before offering it (§6.3). */
export type Candidate = {
  title: string;
  feedUrl: string;
  format: FeedFormat;
  items: number;
  /** ISO 8601, or `""` for a feed whose items carry no date at all. */
  lastPost: string;
  intervalS: number;
  preview: { title: string; at: string }[];
  /**
   * Set when this reader already follows this feed.
   *
   * PER CANDIDATE, because "already followed" is the only part of a discovery
   * that depends on who is asking, and a page can advertise several feeds of
   * which one is followed. The whole-result `following` kind below stays for
   * the case it describes — every candidate already followed, which is what
   * pasting a single feed address produces — and this marks the others without
   * hiding them.
   */
  following?: boolean;
};

/**
 * What a discovery attempt concluded.
 *
 * FOUR distinct failures, not one. M5's test requirement is that each renders
 * its own designed message, because a reader who pasted a site with no feed, a
 * site that timed out, a feed they already follow and a typo need four
 * different next actions — and "something went wrong" serves none of them.
 */
export type DiscoveryResult =
  | { kind: "found"; candidates: Candidate[] }
  | { kind: "none"; reason: string }
  | { kind: "unreachable"; reason: string }
  | { kind: "following"; feedId: number }
  /** Not an address at all. Caught before any lookup. */
  | { kind: "invalid"; reason: string };

/** The result of one on-open extraction (§6.5). */
/** What one check, asked for by hand, turned out to be. */
export type FetchNowResult =
  /** It answered with something new. */
  | { kind: "changed"; itemsNew: number }
  /** 304, or the same bytes as last time. Nothing was written. */
  | { kind: "unchanged" }
  /** It did not answer, or did not answer with a feed. The row says why. */
  | { kind: "failed" }
  /** A check of this feed was already running, so this one did nothing. */
  | { kind: "busy" }
  /** Checked within the last minute; nothing was done. */
  | { kind: "too-soon"; waitS: number };

export type Extraction = {
  articleId: number;
  status: ExtractStatus;
  contentHtml: string | null;
  finalUrl: string | null;
};

// ---------------------------------------------------------------- the viewer

export type User = {
  /** The Clerk user id. There is no second identifier (Appendix B). */
  id: string;
  email: string;
  name: string;
  initials: string;
  tz: string;
  aiEnabled: boolean;
};

/**
 * Who is acting. Resolved from the session once per request and passed down —
 * never taken from a request argument (§3).
 */
export type Viewer = { kind: "anon" } | { kind: "user"; user: User };

/**
 * What a viewer may do.
 *
 * AN ARRAY, with the type derived from it, so there is something to ENUMERATE
 * at runtime. As a bare union this was a type and nothing else, and
 * `assertCan`'s denial test could only name capabilities by hand — it checked
 * two of the eight. A ninth added to the union would have been denied to nobody
 * and tested by nothing, which is the one failure this table cannot afford.
 *
 * `satisfies` keeps the array and the type in step in the only direction that
 * can drift: adding to the array widens the type, and the suite that iterates
 * it then covers the new entry automatically.
 */
export const CAPABILITIES = [
  "read",
  "subscribe",
  "unsubscribe",
  "set-read-state",
  "save",
  "extract",
  "discover",
  "fetch-now",
] as const satisfies readonly string[];

export type Capability = (typeof CAPABILITIES)[number];

// ---------------------------------------------------------------- paging

/*
 * NUMBERED PAGES, AND THE DECISION THAT CHANGED TO GET THEM.
 *
 * This was a keyset cursor — `{ publishedAt, id }`, carried as `?before=` —
 * with §3 and N6 saying "never `OFFSET`, by month three an offset page scan is
 * what makes every query slow". The list had one control: "Older". A reader
 * could walk back and had no way forward, no idea how far they were in, and no
 * way to reach page 4 except by pressing Older three times.
 *
 * Boyan's call was numbered pages, newest first. That is not buildable on a
 * keyset cursor: jumping to page 4 means knowing the fourth page's first row,
 * and the only ways to learn it are to walk there or to count rows — which is
 * `OFFSET` either way. So §3's rule is reversed here deliberately rather than
 * worked around, and `offset-only-in-list.test.ts` (which was
 * `no-offset.test.ts`) now permits it in the ONE query that paginates while
 * still forbidding it everywhere else.
 *
 * WHAT THE OLD RULE WAS RIGHT ABOUT, and the first half is the lesser half:
 *
 *   SPEED. `OFFSET 5000` really does make Postgres walk and discard 5000 rows.
 *   At 50 to a page that is page 101 of a personal reader's own archive, over
 *   an index that already orders exactly as the query does. The cost is real
 *   and small at this product's scale; the warning was written for a scale
 *   this is not.
 *
 *   STABILITY, which is the one that actually bites here. An offset counts
 *   rows, so it is only meaningful while the set holds still — and the default
 *   view's set does not. Reading marks articles read, read articles leave the
 *   Unread scope, and the count the offset was computed against shrinks under
 *   the reader. Measured: 70 unread over two pages becomes 20 over one as page
 *   1 is marked read on scroll, and the "2" button still on screen then
 *   returns nothing. A keyset cursor was immune by construction — it names a
 *   ROW, and that row keeps its place however many others leave.
 *
 *   NOTHING IS LOST WHEN IT HAPPENS: those 20 rows are on page 1. So the fix
 *   is honesty rather than arithmetic — the `past-end` state reports how long
 *   the view is now, instead of implying a page went missing. See
 *   `article-list/index.tsx`.
 */

/**
 * Which articles a list is drawn from.
 *
 * `unread` and `all` are the two halves of the reader's Unread/All toggle over
 * every subscribed feed; `feed` and `folder` narrow it and carry their own
 * copy of the toggle, because the toggle is per-view in the prototype.
 */
export type Scope =
  | { kind: "unread" }
  | { kind: "all" }
  | { kind: "saved" }
  | { kind: "feed"; feedId: number; unreadOnly?: boolean }
  | { kind: "folder"; folderId: number; unreadOnly?: boolean };

/**
 * Filters applied WITHIN a scope.
 *
 * Separate from `Scope` because they compose with every scope rather than
 * replacing one, and because the keyset cursor is only valid for a fixed
 * filter — changing the search term starts a new first page, it does not
 * continue the old one.
 */
export type ListFilter = {
  /** Case-insensitive substring of the title. The reader's "Search titles". */
  query?: string;
};

/**
 * One page of a result set, and the shape of the whole set around it.
 *
 * `total` and `pages` are what numbered buttons are drawn from, so they come
 * back with the rows rather than being asked for separately — a page count
 * derived from a different query than the rows is a page count that can
 * disagree with them.
 */
export type Page<T> = {
  items: T[];
  /** Every row the scope and the search match, across all pages. */
  total: number;
  /** 1-based. Page 1 is the newest, which is where a reader starts. */
  page: number;
  /** At least 1, so an empty list is still "Page 1 of 1" rather than of 0. */
  pages: number;
};

/** §3: 50 per page. */
export const PAGE_SIZE = 50;

/**
 * Pages needed for a row count. At least 1, so an empty list reads "Page 1 of
 * 1" rather than "of 0".
 *
 * HERE RATHER THAN IN EITHER SERVICE, because it was written twice — the same
 * three tokens in `article-service.db.ts` and `article-service.fixtures.ts`.
 * Two copies of the arithmetic that decides how many page buttons to draw is
 * exactly the drift Appendix C's parity rule exists to catch, and it would
 * have shown up as the two implementations disagreeing about `pages` for the
 * same list.
 */
export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}
