import { Suspense } from "react";

import { AppBar } from "@/components/app-bar";
import { Sidebar } from "@/components/sidebar";
import { SidebarSkeleton } from "@/components/sidebar/skeleton";
import { listFolders, listSubscriptions } from "@/lib/server/article-service";
import { requireViewer } from "@/lib/server/viewer";

/*
 * The reader's frame: the app bar, the sidebar, and the grid the panes sit in.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS A LAYOUT AND NOT PART OF `ReaderView`
 * ---------------------------------------------------------------------------
 * Because a layout SURVIVES A NAVIGATION and a page does not.
 *
 * All of this used to be inside `ReaderView`, which both `/reader` and
 * `/feed/[id]` render. Those are two different routes, so clicking a feed in
 * the sidebar unmounted the entire tree — sidebar included — and built a new
 * one. The sidebar's `<Suspense>` was unkeyed in the hope that React would
 * hold the old one on screen, and that is not what an unkeyed boundary does
 * across a route change: the subtree is new, there is nothing to hold, and the
 * fallback shows.
 *
 * Rebuilding the sidebar means running `listSubscriptions`, the most expensive
 * query in the project. Measured against the remote pooler:
 *
 *   listSubscriptions    956 ms    2 rows
 *   listSubscriptions    992 ms   13 rows
 *
 * Two rows cost what thirteen do, so that second is ROUND TRIPS, not work —
 * no amount of indexing removes it. Every feed click spent it redrawing a
 * column whose contents had not changed.
 *
 * The router preserves a shared layout segment across navigations between the
 * routes inside it, so `/reader` -> `/feed/1658` now re-renders the two panes
 * and leaves this alone. The sidebar is read ONCE, when the reader arrives.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT COST TO MOVE, because it is not free
 * ---------------------------------------------------------------------------
 * A LAYOUT CANNOT HAVE `searchParams`. That is deliberate in Next: a layout
 * does not re-render when the query changes, so being handed the query would
 * let it render a stale one. But the sidebar's links carry the reader's scope
 * and search across (`pathWith`), and its highlight depends on `?folder=` —
 * all query state.
 *
 * So `Sidebar` became a client component that reads the URL through
 * `usePathname` and `useSearchParams` instead of taking four props. That is
 * the trade: the sidebar is now client-rendered (it is small, and its data is
 * two to fourteen rows of JSON) in exchange for not re-querying on every
 * click. `useSearchParams` re-renders it on a query change WITHOUT
 * remounting, so the highlight still follows the URL.
 *
 * ONLY THE TWO PANE ROUTES. `/saved` is in `(reader)` but not in `(panes)`,
 * because it is deliberately its own full-width table with no sidebar — see
 * `saved/page.tsx`. A route group is the way to say that: it changes the tree
 * without changing a single URL.
 *
 * `requireViewer()` IS CALLED HERE AS WELL AS IN THE PAGE, and that is free:
 * `getViewer` is wrapped in `cache()`, so the two calls in one request are one
 * lookup. Having it here matters for its own sake — the gate is now above both
 * routes rather than repeated inside each.
 */
export default async function PanesLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  const account = viewer.user;

  /*
   * STARTED, NOT AWAITED — the same pattern as `readerShell`, and for the same
   * reason: awaiting here would block the app bar and the whole grid on the
   * project's slowest query, so the panes could not begin to paint until the
   * sidebar was ready. `SidebarPane` awaits it inside the boundary below.
   */
  const feeds = sidebarData(viewer);

  return (
    /*
     * THE SCREEN IS EXACTLY THE VIEWPORT, AND THE DOCUMENT NEVER SCROLLS.
     *
     * Each pane owns a scrollbar — the list its rows, the reading pane the
     * article (and, framed, a publisher's page that can be 22,000px tall). A
     * document scrollbar on top of those is a third one nobody asked for, and
     * it moves all three panes at once.
     *
     * THE HEIGHT IS MEASURED, NOT ASSUMED. Every pane used to set
     * `h-[calc(100dvh-var(--bar-height))]` itself — and `--bar-height` is 56px
     * while the bar RENDERS 57px, because of its bottom border. So every pane
     * was 1px too tall, the document scrolled by exactly 1px, and the browser
     * drew a page scrollbar for it. `flex-1` takes whatever the bar leaves, so
     * the arithmetic cannot drift again.
     *
     * `min-h-0` ON THE GRID is what makes that work: a flex child's default
     * `min-height: auto` refuses to shrink below its content, so without it the
     * row grows to fit the tallest pane and the overflow comes straight back.
     */
    <div className="flex h-dvh flex-col overflow-hidden">
      <AppBar accountName={account.name} initials={account.initials} current="reader" />
      <div className="grid min-h-0 flex-1 md:grid-cols-[var(--side-w)_minmax(0,1fr)] lg:grid-cols-[var(--side-w)_var(--list-w)_minmax(0,1fr)]">
        {/*
         * SEEN ONCE PER VISIT, now that this is a layout. It is the first
         * paint's placeholder and nothing else: a navigation inside the reader
         * does not reach this boundary any more.
         */}
        <Suspense fallback={<SidebarSkeleton />}>
          <SidebarPane feeds={feeds} />
        </Suspense>

        {/* The list and the reading pane, which ARE the page. */}
        {children}
      </div>
    </div>
  );
}

type Viewer = Awaited<ReturnType<typeof requireViewer>>;

/**
 * The sidebar's two reads, together.
 *
 * `listSubscriptions` carries the unread counts and today's `fetch_log`
 * counters, which is the whole reason the sidebar is the one surface that pays
 * for it — `readerShell` deliberately uses the cheap `listFeedLabels`
 * projection instead (~243 ms) because the panes draw none of those numbers.
 */
async function sidebarData(viewer: Viewer) {
  const [subs, folders] = await Promise.all([listSubscriptions(viewer), listFolders(viewer)]);
  return { subs, folders };
}

/**
 * The sidebar, awaiting its own data so the boundary above has something to
 * suspend on.
 *
 * A `<Suspense>` only shows its fallback while a CHILD is suspended, and a
 * child suspends by awaiting — so awaiting in the layout itself would simply
 * make the layout slower and show nothing. Same lesson as `ListPane`.
 */
async function SidebarPane({ feeds }: { feeds: ReturnType<typeof sidebarData> }) {
  const { subs, folders } = await feeds;
  return <Sidebar folders={folders} subs={subs} />;
}
