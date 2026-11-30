import { ingestItems, type FeedTrust, type LadderCounters } from "./dedupe";
import { recordPoll, type PollTransport } from "./fetch-log";
import { recordTrust, type TrustOutcome } from "./guid-trust";
import type { RawItem } from "@/lib/types";

/*
 * One poll's worth of writes, in the one order that works.
 *
 * `ingestItems` resolves and writes the articles; two things then have to
 * happen, in this order:
 *
 *   1. INGEST          the ladder, which produces the counters
 *   2. RECORD THE POLL `fetch_log`, which is the history step 3 reads
 *   3. RECORD TRUST    `clean_polls`, and `guid_unstable` from the last three
 *                      rows — INCLUDING the one just written
 *
 * THERE USED TO BE A STEP BETWEEN 1 AND 2: resurfacing the read state of the
 * articles this poll revised, for feeds whose subscribers had opted into it.
 * That feature is gone — an edit now always keeps the read mark — so the
 * ordering constraint it carried (before the log, because a failed resurface
 * would make a `fetch_log` row claiming a clean poll wrong) is gone with it.
 *
 * Step 3 after step 2 is the subtle one. The detector asks "have the last three
 * polls all collapsed by address?", and the poll that just finished is one of
 * those three. Running trust first would judge a feed on its previous three
 * polls and let the newest evidence wait a tick — so a feed would be demoted
 * one poll later than §6.1 says, and the test asserting "the fourth poll
 * inserts 0" would be asserting the fifth.
 *
 * M9 owns the sweep that calls this: the lease, the conditional GET, the budget
 * and the concurrency limits. This function is deliberately ignorant of all of
 * it — it takes items that have already been fetched and normalised, so it can
 * be tested without a network.
 */

export type PollOutcome = {
  counters: LadderCounters;
  trust: TrustOutcome;
  fetchLogId: bigint;
};

/** A poll that fetched and parsed items. */
export async function runPoll(
  feed: FeedTrust,
  items: RawItem[],
  transport: PollTransport,
  now: Date = new Date(),
): Promise<PollOutcome> {
  const { counters } = await ingestItems(feed, items, now);

  const fetchLogId = await recordPoll(feed.id, counters, transport);
  const trust = await recordTrust(feed.id, counters);

  return { counters, trust, fetchLogId };
}
