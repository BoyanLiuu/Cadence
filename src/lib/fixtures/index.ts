import type { Subscription, Tick, User } from "@/lib/types";

import { articles } from "./articles";
import { D, NOW, feeds, makeFolders } from "./feeds";

/*
 * The fixture corpus: a READ-ONLY typed module, not a store.
 *
 * Appendix C rule 1 — no localStorage, no IndexedDB, no reducer, no Zustand. A
 * local store would force every pane to `"use client"` and leave fake
 * persistence to unpick in phase 2. Everything here is frozen, so a component
 * that tries to mutate it fails loudly in development instead of appearing to
 * work and losing the write on reload.
 *
 * `hallmark/data.js` is the source. This module replaces it; neither it nor the
 * feed-body corpus M2 adds is deleted (Appendix C rule 5).
 */

export const SAMPLE_NOW = NOW;

/** The one fixture reader. M11 replaces this with the Clerk session. */
export const sampleUser: User = {
  // Shaped like a Clerk id because that is what the column holds (Appendix B).
  id: "user_2sampleElifBrandt",
  email: "elif@example.com",
  name: "Elif Brandt",
  initials: "EB",
  tz: "UTC",
};

/*
 * Subscriptions carry what the prototype hung off the feed: the folder, the
 * title override and the date followed. A feed row is shared by every reader;
 * these three are one reader's own.
 */
const following: (Pick<Subscription, "feedId" | "folderId" | "subscribedAt"> &
  Partial<Subscription>)[] = [
  { feedId: 1, folderId: 1, subscribedAt: D("09-02T18:20") },
  { feedId: 2, folderId: 1, subscribedAt: D("09-02T18:24") },
  { feedId: 3, folderId: 1, subscribedAt: D("09-14T08:02") },
  { feedId: 4, folderId: 1, subscribedAt: D("10-01T12:40") },
  { feedId: 5, folderId: 2, subscribedAt: D("09-02T18:31") },
  { feedId: 6, folderId: 2, subscribedAt: D("09-20T21:10") },
  { feedId: 7, folderId: 2, subscribedAt: D("09-02T18:40") },
  { feedId: 8, folderId: 2, subscribedAt: D("09-02T18:44") },
  { feedId: 9, folderId: 3, subscribedAt: D("10-03T19:05") },
  // The changelog is the one feed with full text off, because its feed body is
  // already complete. (It was also the one that opted an edit back into
  // unread, before `resurface_on_revision` was removed.)
  {
    feedId: 10,
    folderId: 3,
    subscribedAt: D("09-28T10:15"),
    fullTextMode: "off",
  },
  { feedId: 11, folderId: 3, subscribedAt: D("11-11T15:02") },
  { feedId: 12, folderId: 3, subscribedAt: D("09-02T18:52") },
];

export const subscriptions: readonly Subscription[] = following.map((s) => ({
  userId: sampleUser.id,
  customTitle: null,
  fullTextMode: "on_demand",
  ...s,
}));

/** The six most recent poll runs that fetched anything, grouped from `fetch_log`. */
export const ticks: readonly Tick[] = [
  { at: D("11-12T09:37"), work: [{ feedId: 1, code: 304 }] },
  {
    at: D("11-12T09:33"),
    work: [{ feedId: 3, code: 200, note: "1 matched by address" }],
  },
  { at: D("11-12T09:30"), work: [{ feedId: 10, code: 200, note: "1 revised" }] },
  {
    at: D("11-12T09:26"),
    work: [{ feedId: 2, code: 200, note: "1 new, 2 matched by address" }],
  },
  { at: D("11-12T09:24"), work: [{ feedId: 12, code: "timeout" }] },
  {
    at: D("11-12T09:22"),
    work: [
      { feedId: 1, code: 200, note: "1 new" },
      { feedId: 7, code: 304 },
    ],
  },
];

/*
 * THREE EXPORTS WERE REMOVED HERE: `discovery`, `SAMPLE_ADDRESSES` and
 * `unfollowed`.
 *
 * All three served the FIXTURES DISCOVERY MODE — canned
 * `POST /api/feeds/discover` answers for five `.example` addresses, so that a
 * clone with no database could demonstrate every way the add-feed search can
 * end. That mode went with the fixtures service implementation: discovery now
 * always fetches the real web, `lib/fixtures/discover.ts` is gone, and these
 * had no reader left outside their own deleted tests.
 *
 * The REST of this corpus is untouched and still load-bearing: `prisma/seed.ts`
 * writes it and the suites assert against it (Appendix C rule 5).
 */

/*
 * This reader's folders, plus ONE belonging to somebody else.
 *
 * The foreign row is deliberate and it is load-bearing. Folders are per-user
 * (Appendix D), so a read that forgets to scope by `userId` is correct while
 * every row belongs to one reader and leaks the moment M11 adds a second. With
 * a foreign row in the corpus, `listFolders` returning `[...folders]` fails a
 * test instead of passing until production. Nothing subscribes into it.
 */
export const folders = [
  ...makeFolders(sampleUser.id),
  { id: 90, userId: "user_2someoneElse", name: "Someone else's folder", position: 0 },
];

export { articles, feeds, D };

/*
 * Frozen deeply, so "read-only" is enforced rather than documented. A pane that
 * pushes onto `articles` throws here instead of silently working in dev and
 * losing the change on the next request.
 */
function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value as object)) return value;
  seen.add(value as object);
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key], seen);
  }
  return Object.freeze(value);
}

deepFreeze(folders);
deepFreeze(feeds);
deepFreeze(articles);
deepFreeze(subscriptions);
deepFreeze(ticks);
deepFreeze(sampleUser);
