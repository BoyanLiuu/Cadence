import type { Feed } from "@/lib/types";

/*
 * Which rung this feed's items are matched on — §6.1's learned guid trust.
 *
 * IT WAS `revision-override.tsx` AND IT HAD A SECOND HALF: a per-subscription
 * `resurface_on_revision` toggle, the hedge on Appendix G question 3, letting a
 * reader say "for THIS feed, an edit should put the article back in unread".
 * Right for a changelog or a status page, where the edit is the news.
 *
 * Removed with the rest of that feature. Q3's answer is now unconditional: an
 * edited article keeps its `read_at` and gets a "Revised" badge, following
 * NewsBlur (§6.2). The reasoning for the default is why it was safe to make it
 * the only behaviour — a CMS re-rendering bodies on every deploy would
 * otherwise make a feed permanently and falsely unread, and an unread count
 * that cannot be cleared is the failure §6.1 says actually loses readers.
 *
 * So this file is named for what is left of it.
 */

/**
 * Which rung this feed's items are matched on, and why — §6.1's learned state.
 *
 * `guid_trust_override` is deliberately NOT shown. It exists on the row and in
 * `UpdateSubscriptionInput`, but not on the `Feed` domain type, so this
 * component cannot read it — and adding it would mean widening the type, the
 * twelve fixture feeds and the parity seam for a control M8 does not build.
 * The two states M8 is about, both learned rather than configured, are here.
 */
function trustLine(feed: Feed): { label: string; detail: string } {
  if (feed.guidUnstable) {
    return {
      label: "Matched by address",
      detail: feed.guidUnstableSince
        ? `This feed changed its ids on every build, so they stopped being trusted on ${feed.guidUnstableSince.slice(0, 10)}. That is permanent.`
        : "This feed changed its ids on every build, so they stopped being trusted. That is permanent.",
    };
  }
  if (feed.cleanPolls !== null && feed.cleanPolls < 3) {
    return {
      label: "Matched by address while it is new",
      detail: `Trusted slowly: ${feed.cleanPolls} of 3 checks have shown its ids holding still. Until then every item is matched on its address first, so nothing arrives twice.`,
    };
  }
  return {
    label: "Matched by the feed's own ids",
    detail: "Its ids have held still, so they are trusted. Addresses are still checked after them.",
  };
}

export function FeedMatching({ feed }: { feed: Feed }) {
  const trust = trustLine(feed);

  return (
    <section className="gap-md grid">
      <h2>How this feed is matched</h2>

      <div className="gap-2xs border-rule bg-paper-hi px-lg py-md grid border">
        <p className="text-ink font-medium">{trust.label}</p>
        <p className="text-ink-2 text-sm">{trust.detail}</p>
      </div>
    </section>
  );
}
