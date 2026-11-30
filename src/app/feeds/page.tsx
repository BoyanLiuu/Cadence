import { Suspense } from "react";

import { AppBar } from "@/components/app-bar";
import { FeedHealthSkeleton } from "./skeleton";
import { HealthTable } from "@/components/health/health-table";
import { TickTimeline } from "@/components/health/tick-timeline";
import { feedsNeedingAttention } from "@/components/sidebar/attention";
import { listFolders, listSubscriptions, listTicks } from "@/lib/server/article-service";
import { requireViewer } from "@/lib/server/viewer";

/*
 * `GET /feeds` — the health table and the tick timeline.
 *
 * The evidence screen (§6.2): `fetch_log` is the only proof the ladder works,
 * and this is where it is read. The glossary in the right rail is part of that
 * — a column headed "Collapsed" showing "92% by address" means nothing until
 * someone says what it counts, and the number it reports is the one that tells
 * you a publisher's GUIDs cannot be trusted.
 */
export default async function FeedHealthPage() {
  const viewer = await requireViewer();
  // `requireViewer()` redirected an anon away, so this is always a reader.
  const account = viewer.user;

  /*
   * THE BAR FIRST, THE EVIDENCE BEHIND A BOUNDARY.
   *
   * The three reads below are the slowest set on any screen here —
   * `listSubscriptions` alone was measured at ~600 ms against the remote
   * pooler, carrying every feed's unread count and today's counters — and
   * awaiting them before rendering meant a click on "Feeds" showed the
   * previous screen for about a second.
   *
   * NOT A `loading.tsx`, which was tried and reverted: it paints in the same
   * frame as the click, but it begins the response BEFORE `requireViewer()`,
   * so a signed-out visitor received 200 and a skeleton containing "Add feed"
   * and "Sign out" for a second before a meta-refresh redirect, in place of an
   * immediate 307. `smoke.spec.ts` caught it. Running the gate first costs the
   * one round trip it takes and leaves the redirect untouched.
   */
  return (
    <>
      <AppBar accountName={account.name} initials={account.initials} current="feeds" />
      <Suspense fallback={<FeedHealthSkeleton />}>
        <FeedHealth viewer={viewer} />
      </Suspense>
    </>
  );
}

/** The health screen's own reads, so the boundary above has something to wait on. */
async function FeedHealth({ viewer }: { viewer: Awaited<ReturnType<typeof requireViewer>> }) {
  const [subs, folders, ticks] = await Promise.all([
    listSubscriptions(viewer),
    listFolders(viewer),
    listTicks(viewer),
  ]);

  const attention = feedsNeedingAttention(subs);
  const checksToday = subs.reduce((n, s) => n + s.feed.today.checks, 0);
  const feedTitleOf = (id: number) => {
    const sub = subs.find((s) => s.feedId === id);
    return sub ? (sub.customTitle ?? sub.feed.title) : "Unknown feed";
  };

  return (
    <main className="px-lg py-xl gap-2xl mx-auto grid max-w-[1400px]">
      {/* A plain grid now the "Add feed" link is gone: the dialog in the app
            bar adds feeds from every screen, so a second entry point here was
            a page a reader had to come back from. */}
      <header className="gap-xs grid">
        <h1>Feeds</h1>
        <p className="text-muted num text-sm">
          {subs.length} feeds, {attention.length} needing attention. {checksToday} checks since
          00:00 UTC.
        </p>
      </header>

      <section className="gap-md grid">
        <h2>Today, since 00:00 UTC</h2>
        <HealthTable subs={subs} folders={folders} />
      </section>

      {/*
       * ONE COLUMN NOW. This was a two-column grid with a glossary rail
       * beside the timeline — definitions of "a tick", "Checked every", "Not
       * modified", "Collapsed" and the ids-held line, plus a note about
       * `fetch_log`.
       *
       * Removed on Boyan's call, and the reasoning is worth keeping: a
       * glossary is what a screen needs when its columns do not explain
       * themselves, and five paragraphs of prose beside a table of twelve
       * numbers is a lot of reading to do before the table means anything. The
       * figures it described are still there; what has gone is the wall of
       * text asserting that they matter.
       *
       * WHAT THAT COSTS, stated rather than discovered later: "Collapsed · ids
       * held" is the one column nobody can guess, and Appendix E asks this
       * screen to let a reader VERIFY the deduplication rather than trust it.
       * If that column stops being legible, the answer is a better column —
       * not the rail coming back.
       */}
      <section className="gap-md grid min-w-0">
        <h2>The last six ticks that fetched</h2>
        <TickTimeline ticks={ticks} feedTitleOf={feedTitleOf} />
      </section>
    </main>
  );
}
