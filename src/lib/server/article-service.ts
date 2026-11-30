export {
  countUnread,
  getArticle,
  getFeedHealth,
  listArticles,
  listFeedLabels,
  listFolders,
  listSubscriptions,
  listTicks,
} from "./article-service.db";

/*
 * The data access boundary (ARCHITECTURE Appendix C) — now a single door
 * rather than a chooser.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS FILE USED TO BE, AND WHY IT IS NOT THAT ANY MORE
 * ---------------------------------------------------------------------------
 * It picked between `article-service.db.ts` and `article-service.fixtures.ts`
 * at import time — Postgres when `DATABASE_URL` was set, a frozen in-memory
 * corpus when it was not — so that Appendix C's phase-2 check could be run:
 * "swap the service implementation back to fixtures and the UI must be
 * identical." `service-parity.test.ts` asserted that, query by query.
 *
 * THE SEAM TEST WAS RETIRED DELIBERATELY, with its costs understood. Two
 * things it bought are now gone:
 *
 *   A CLONE WITH NO DATABASE NO LONGER RUNS THE SCREENS. Reads go to Postgres
 *   and fail without it. The writes still say so in words — see `NoDatabase`
 *   in `mutations.ts`, which is keyed on `DATABASE_URL` itself rather than on
 *   which implementation loaded, so that message survived this change.
 *
 *   THE "UI IS IDENTICAL" CHECK IS NO LONGER MECHANICAL. It was the only thing
 *   that could catch one implementation drifting from the other.
 *
 * What it cost to keep was a parity suite comparing a frozen corpus against a
 * LIVE development database. Every row read or marked by hand moved the real
 * side, so 18 of its cases were permanently red for reasons that were never
 * about the code — and a suite that is always failing stops being read. The
 * fixture corpus itself stays (`lib/fixtures/`): it is what `prisma/seed.ts`
 * writes and what the tests assert against, which is Appendix C rule 5 and is
 * untouched by this.
 *
 * THE FILE STAYS even with one implementation behind it, because the boundary
 * is the rule: §3 says screens import from here and never reach for Prisma, so
 * there is still exactly one place that knows where data comes from.
 */

/**
 * Whether there is a database to talk to.
 *
 * Replaces `dataSource`, which answered "db" or "fixtures" — a question with
 * one possible answer now. Callers that used it were really asking this one:
 * a write with nowhere to go should say so in a sentence rather than surface a
 * driver error.
 *
 * READ AT MODULE LOAD, like the chooser it replaces. Configuration does not
 * change under a running process, and the alternative is every write paying
 * for an environment lookup it will never see change.
 */
export const hasDatabase: boolean = Boolean(process.env.DATABASE_URL);
