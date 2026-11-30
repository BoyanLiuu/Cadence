-- Drops the columns, table and enum for features that were designed and never
-- built. ARCHITECTURE Appendix D described all of them; none was ever written
-- to by any code path.
--
-- EVERY ONE WAS VERIFIED EMPTY FIRST, against the development database that
-- has carried real feeds since M12:
--
--   summaries                                 0 rows  (table itself empty)
--   feeds.favicon_key    IS NOT NULL          0 rows
--   feeds.hub_url        IS NOT NULL          0 rows
--   subscriptions.filter_rules IS NOT NULL    0 rows
--   articles.image_url   IS NOT NULL          0 rows
--   articles.enclosure   IS NOT NULL          0 rows
--   user_articles.progress IS NOT NULL        0 rows
--   users.ai_enabled = true                   0 rows
--
-- So this is not a data migration. It is the schema catching up with what the
-- code actually does, and it is IRREVERSIBLE in the sense that matters: the
-- columns can be re-added by a later migration, but anything a future feature
-- wanted to put in them has to be designed again from the doc, not recovered.
--
-- `IF EXISTS` throughout. A database that never ran the migration adding a
-- column should not fail here, and the drop is idempotent either way.

-- `summaries` — AI summaries (§2). The invalidation strategy was the whole
-- design: keyed on `(article_id, content_hash)` so a revision moves the key and
-- the lookup simply misses, with no TTL. Nothing ever inserted a row; only a
-- test did, and `db/merge.ts` re-pointed rows that never existed. The key
-- design is recorded in that file's step 3 for whenever it is built.
DROP TABLE IF EXISTS cadence.summaries;

-- `merge_rung` — an enum no column was ever declared with. The rung that
-- collapsed an item IS recorded, as the three `fetch_log.merged_by_*` counters,
-- which is where the health screen reads it from.
DROP TYPE IF EXISTS cadence.merge_rung;

-- Reader-level: the AI toggle for a feature with no implementation behind it.
-- It reached the `Viewer` type and stopped there.
ALTER TABLE cadence.users DROP COLUMN IF EXISTS ai_enabled;

-- Feed-level.
--   favicon_key  a key into a favicon store that was never created
--   hub_url      WebSub/PubSubHubbub push, never implemented; the scheduler
--                polls on an interval it learns instead (§6.4)
ALTER TABLE cadence.feeds DROP COLUMN IF EXISTS favicon_key;
ALTER TABLE cadence.feeds DROP COLUMN IF EXISTS hub_url;

-- Per-subscription filter rules. The reader's Unread/All choice and the title
-- search are URL state, not stored rules, and nothing ever read this.
ALTER TABLE cadence.subscriptions DROP COLUMN IF EXISTS filter_rules;

-- Article-level.
--   image_url  a lead image for a card layout the reader does not have
--   enclosure  podcast and media attachments. `ingest/parse.ts` still mentions
--              `rel="enclosure"` when picking an entry's link, which is a
--              different thing and stays — that is link resolution, not an
--              attachment being stored.
ALTER TABLE cadence.articles DROP COLUMN IF EXISTS image_url;
ALTER TABLE cadence.articles DROP COLUMN IF EXISTS enclosure;

-- Reading position within an article. `read_at` and `saved_at` on the same row
-- are live; this was for a progress bar that was never built.
ALTER TABLE cadence.user_articles DROP COLUMN IF EXISTS progress;
