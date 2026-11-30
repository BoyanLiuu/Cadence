import { afterAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db/client";
import { CAN_WRITE_DB } from "@/lib/db/guards";
import type { RawItem } from "@/lib/types";

import { type FeedTrust } from "./dedupe";
import { runPoll } from "./poll";

/*
 * What this suite is for: the bug that destroys trust.
 *
 * §6.2: an edit is NOT a re-publication. A publisher fixing a typo must not
 * re-notify every subscriber, and a CMS that re-renders bodies on every deploy
 * would otherwise make a feed PERMANENTLY and falsely unread — an unread count
 * that cannot be cleared, which §6.1 names as the failure that actually loses
 * readers.
 *
 * So a revision must produce exactly ONE row, with `revised_at` set,
 * `revision_count` incremented, and **`read_at` untouched**.
 *
 * THERE USED TO BE A HEDGE: a per-subscription `resurface_on_revision`, off by
 * default, which put an edited article back in unread for feeds that asked for
 * it (Appendix G question 3). Five cases in this file covered it — who got
 * resurfaced, who did not, and the `was_read_at` timestamp it left behind. The
 * feature is gone and so are they; what remains is the rule it hedged, which
 * is now the only behaviour: an edit keeps the read mark, always.
 */

const describeDb = CAN_WRITE_DB ? describe : describe.skip;

let seq = 0;
const unique = () => `${Date.now()}-${seq++}`;

const TRANSPORT = { statusCode: 200, bytes: 2048 };

const item = (o: Partial<RawItem> = {}): RawItem => ({
  guid: null,
  url: null,
  title: "An article that will be edited",
  author: null,
  publishedAt: "2026-11-12T09:12:00.000Z",
  contentHtml: "<p>The body as first published.</p>",
  summaryHtml: null,
  xmlBase: null,
  ...o,
});

const made: { feeds: bigint[]; users: string[] } = { feeds: [], users: [] };

async function makeFeed(): Promise<FeedTrust> {
  const rows = await prisma.$queryRaw<{ id: bigint }[]>`
    INSERT INTO cadence.feeds (feed_url, url_hash, title, clean_polls, status)
    VALUES (${`https://revision-${unique()}.example/feed`},
            decode(md5(random()::text), 'hex'), 'Revision probe', 3, 'active')
    RETURNING id`;
  made.feeds.push(rows[0].id);
  return { id: rows[0].id, guidUnstable: false, cleanPolls: 3, guidTrustOverride: "auto" };
}

/** A reader subscribed to the feed. */
async function makeReader(feedId: bigint): Promise<string> {
  const id = `rev-user-${unique()}`;
  await prisma.$executeRaw`
    INSERT INTO cadence.users (id, email, name)
    VALUES (${id}, ${`${id}@probe.example`}, 'Revision probe')`;
  await prisma.$executeRaw`
    INSERT INTO cadence.subscriptions (user_id, feed_id, created_at)
    VALUES (${id}, ${feedId}, now())`;
  made.users.push(id);
  return id;
}

async function markRead(userId: string, articleId: bigint, at: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO cadence.user_articles (user_id, article_id, read_at)
    VALUES (${userId}, ${articleId}, ${new Date(at)})`;
}

async function readState(userId: string, articleId: bigint) {
  const rows = await prisma.$queryRaw<{ read_at: Date | null }[]>`
    SELECT read_at FROM cadence.user_articles
    WHERE user_id = ${userId} AND article_id = ${articleId}`;
  return rows[0] ?? null;
}

async function articleState(articleId: bigint) {
  const rows = await prisma.$queryRaw<
    { revised_at: Date | null; revision_count: number; content_html: string | null }[]
  >`
    SELECT revised_at, revision_count, content_html FROM cadence.articles
    WHERE id = ${articleId}`;
  return rows[0];
}

describeDb("an edited article", { timeout: 180_000 }, () => {
  afterAll(async () => {
    if (made.feeds.length > 0) {
      await prisma.$executeRaw`DELETE FROM cadence.feeds WHERE id = ANY(${made.feeds}::bigint[])`;
    }
    for (const id of made.users) {
      await prisma.$executeRaw`DELETE FROM cadence.users WHERE id = ${id}`;
    }
    await prisma.$disconnect();
  });

  it("yields ONE row with revised_at set, the count incremented, and read_at UNTOUCHED", async () => {
    // The plan's acceptance criterion, verbatim.
    const feed = await makeFeed();
    const userId = await makeReader(feed.id);
    const guid = `edited-${unique()}`;
    const url = `https://revision-${unique()}.example/post`;

    const first = await runPoll(feed, [item({ guid, url })], TRANSPORT);
    expect(first.counters.itemsNew).toBe(1);
    const articleId = await onlyArticle(feed.id);
    await markRead(userId, articleId, "2026-11-13T08:00:00.000Z");

    const edited = await runPoll(
      feed,
      [item({ guid, url, contentHtml: "<p>The body, corrected after publication.</p>" })],
      TRANSPORT,
    );

    expect(edited.counters.itemsNew).toBe(0);
    expect(edited.counters.revised).toBe(1);
    expect(await countArticles(feed.id)).toBe(1);

    const article = await articleState(articleId);
    expect(article.revised_at).not.toBeNull();
    expect(article.revision_count).toBe(1);
    expect(article.content_html).toBe("<p>The body, corrected after publication.</p>");

    // THE ASSERTION. An edit is not a re-publication.
    const state = await readState(userId, articleId);
    expect(state?.read_at?.toISOString()).toBe("2026-11-13T08:00:00.000Z");
  });

  it("does not count an UNCHANGED re-poll as a revision", async () => {
    // The negative case, and the one a CMS re-rendering identical bodies hits
    // every tick. Without it, `revision_count` climbs forever and the badge is
    // permanently on.
    const feed = await makeFeed();
    const guid = `unchanged-${unique()}`;
    const url = `https://revision-${unique()}.example/same`;

    await runPoll(feed, [item({ guid, url })], TRANSPORT);
    const articleId = await onlyArticle(feed.id);

    const again = await runPoll(feed, [item({ guid, url })], TRANSPORT);
    expect(again.counters.revised).toBe(0);

    const article = await articleState(articleId);
    expect(article.revised_at).toBeNull();
    expect(article.revision_count).toBe(0);
  });
});

async function onlyArticle(feedId: bigint): Promise<bigint> {
  const rows = await prisma.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM cadence.articles WHERE feed_id = ${feedId} ORDER BY id LIMIT 1`;
  return rows[0].id;
}

async function countArticles(feedId: bigint): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM cadence.articles WHERE feed_id = ${feedId}`;
  return Number(rows[0].n);
}
