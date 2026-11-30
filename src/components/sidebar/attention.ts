import type { SubscriptionWithUnread } from "@/lib/types";

/*
 * Which feeds are not simply working, and how to say so.
 *
 * ITS OWN MODULE BECAUSE IT HAS TWO CALLERS ON TWO SIDES OF THE BOUNDARY, and
 * that is a constraint worth writing down rather than rediscovering.
 *
 * `troubleOf` and `feedsNeedingAttention` lived in `index.tsx` beside the
 * component that renders them. Then `Sidebar` had to become a client component
 * — a layout cannot be given `searchParams`, so it reads the URL itself — and
 * `"use client"` applies to the WHOLE FILE: every export in it becomes a
 * client reference. `/feeds` is server-rendered and calls
 * `feedsNeedingAttention` directly, so it stopped working at runtime with
 *
 *   "Attempted to call feedsNeedingAttention() from the server but
 *    feedsNeedingAttention is on the client."
 *
 * Nothing caught it: the types are identical either way, so `tsc` was happy,
 * and the route is dynamic, so the build never rendered it.
 *
 * These are pure functions over a row — no hooks, no DOM, no database — so the
 * fix is to put them where both sides can import them. §6.4 is the reason they
 * are shared at all: a dead feed has to be surfaced with its error history,
 * and the sidebar's inline warning and the `/feeds` table are two views of one
 * rule. Two copies of it would drift.
 */

/** The copy for a feed that is not simply working, or null if it is. */
export function troubleOf(sub: SubscriptionWithUnread): string | null {
  const { feed } = sub;
  const day = (iso: string | null | undefined) =>
    iso
      ? new Date(iso).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        })
      : "";

  switch (feed.status) {
    case "not_a_feed":
      return `Not a feed since ${day(feed.notFeedAt ?? feed.lastError?.at)}`;
    case "dead": {
      const code =
        typeof feed.lastError?.code === "number" ? `all ${feed.lastError.code}s` : "no answer";
      return `Stopped ${day(feed.deadAt)}, ${code}`;
    }
    case "backoff":
      return `Retrying, ${feed.consecutiveFailures} failures`;
    default:
      return null;
  }
}

export function feedsNeedingAttention(subs: SubscriptionWithUnread[]): SubscriptionWithUnread[] {
  return subs.filter((s) => troubleOf(s) !== null);
}
