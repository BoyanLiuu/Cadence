<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Cadence — a personal RSS reader. One story. Six feeds. One unread row. Three feeds deliver the same article at slightly different addresses; the tracking parameters and fragments are struck through and they resolve to one address key, one row, one unread.">
</p>

**Cadence is a personal RSS reader that keeps one row per article, however many feeds carry it.**

Follow a local paper, a national one and an aggregator, and the same story arrives three times. Most readers show you three rows, and your unread count stops meaning anything. Cadence collapses them into one — and shows you exactly which addresses it matched, so you can check the collapse rather than trust it.

[**Live app →**](https://cadence-henna-omega.vercel.app/) &nbsp;·&nbsp; The home page and sign-in are public; reading needs an account.

---

## It shows you its work

<p align="center">
  <img src="./assets/readme/reader.png" width="100%" alt="The Cadence reader: a sidebar of folders with unread counts, the article list in the middle with a row badged 'Also in 2 feeds', and the open article on the right above a panel titled 'Also in 2 feeds: one row, 3 arrivals' listing Harbour Wire, The Lowland Courier and Northgate Daily with each feed's raw address and the discarded parts struck through.">
</p>

The panel on the right is the part worth looking at. Three feeds delivered this story at three addresses. Cadence shows each one as it arrived, strikes through the parts it discarded — `?utm_source=lowland`, a `#top` fragment, a stray `www.` — and names the key they all reduced to:

> **Address key** &nbsp;`harbourwire.example/2026/11/12/tidal-barrier-vote`<br>
> The same key 3 times, so one row and one unread.

Deduplication that you cannot inspect is indistinguishable from articles going missing. So the reader can always see which feeds collapsed, what was thrown away, and why.

<sub>The screenshots use the seeded demo corpus — invented publishers on the reserved <code>.example</code> domain — so this collapse is reproducible by anyone who runs <code>pnpm db:seed</code>. The matching itself is the same code path a real poll takes.</sub>

---

## How one poll becomes one row

<p align="center">
  <img src="./assets/readme/pipeline.svg" width="100%" alt="One poll: claim what is due using a lease rather than a lock, fetch conditionally so a 304 writes nothing, parse RSS, Atom or JSON Feed, then resolve and store. The ladder in order: first the publisher's own id, second the canonical address — global, and the rung that collapses feeds — third the title plus opening text, for feeds that rewrite both.">
</p>

A scheduled sweep claims the feeds that are due, fetches each one conditionally, and resolves every item down three rungs in order:

1. **The publisher's own id.** Trusted only once a feed has proved it keeps ids stable — several large feeds regenerate them on every build, and a feed that does is demoted automatically.
2. **The canonical address**, with tracking parameters, fragments and host variations removed. This rung is **global rather than per-feed**, which is what makes one story from six feeds into one row.
3. **The title and opening text**, hashed — the fallback for feeds that rewrite both the id and the URL.

Every arrival is recorded even when the article collapses, so a feed-scoped list still shows a story another feed happens to own. An edit marks the article changed and **never** resets your read state.

---

## What else it does

| | |
|---|---|
| **An unread count that is true** | Counted from what you have read, every time it is shown — never a stored number that drifts from the list. |
| **Teaser feeds, read in full** | A feed that sends one paragraph has the article fetched once, on open, through Readability, then sanitised against a tag allowlist and kept. |
| **The publisher's page, in the pane** | Where a page can be framed, it is served through a signed same-origin proxy so it renders at its real height inside the reader instead of in a scrolling box. Cadence's own cleaned copy is the fallback. |
| **Polling that adapts** | Each feed earns its own interval from how often it actually publishes, with exponential backoff on failure and a feed marked dead after sustained silence. |
| **Evidence, not vibes** | Every poll writes a row: status, items seen, items new, and which rung collapsed what. |

<p align="center">
  <img src="./assets/readme/health.png" width="100%" alt="The Cadence feed health table: each feed's state, last check, not-modified and new counts, how often it is checked and when it is next due, with three feeds flagged as needing attention.">
</p>

---

## Run it

Needs **Node 24**, **pnpm**, and a **Postgres** database.

```bash
git clone https://github.com/BoyanLiuu/Cadence.git
cd Cadence
pnpm install
cp .env.example .env     # then fill it in — every variable is documented in place
pnpm db:deploy           # migrations only, never `db push`
pnpm dev                 # http://localhost:3020
```

`.env.example` explains each variable and what breaks without it. The short version:

| Variable | Why it matters |
|---|---|
| `DATABASE_URL`, `DIRECT_URL` | The pooled and direct connections. They differ by one query parameter and, in deployment, by port. |
| `CRON_SECRET` | The poll endpoint **refuses every request** without it, so feeds silently never update. |
| `CADENCE_IMG_SECRET` | Signs the image and page proxies. Unset, images are dropped rather than served unsigned. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Accounts. Missing either one makes every route fail. |

Deploying is documented in [DEPLOY.md](DEPLOY.md), including the checks worth running against a fresh deployment — the first of which is proving the poll endpoint answers `401` to a stranger.

```bash
pnpm check        # typecheck, lint, format
pnpm test         # unit and component suites
pnpm test:db      # the suites that write to Postgres (opt-in)
pnpm test:e2e     # browser tests
```

---

## Built with

Next.js App Router · React · TypeScript · Postgres via Prisma · Clerk · Tailwind · Vitest · Playwright

The parsing, canonicalisation and hashing are pure modules with no database or network in them, because that is where a silent, permanent mistake would live. The test suites concentrate there: the dedup ladder, the sanitiser, URL canonicalisation, the scheduler's backoff curve, and the sanitiser's behaviour against markup designed to defeat it.

## Known limits

- **Accounts run on Clerk's development instance.** Expect a development badge on the sign-in card and strict usage caps. Fine for one reader; not yet right for a shared one.
- **The hosted demo polls once a day**, at 07:00 UTC with up to an hour of drift — the limit of Vercel's Hobby plan. Self-hosted, the sweep can run as often as you like.
- **One reader at a time** is the design. Everything is scoped per account, but nothing is built for sharing.
- **The framed publisher view serves third-party HTML from this origin**, behind `script-src 'none'`, a sandbox without `allow-scripts`, and server-side script stripping. It also bypasses the image proxy, so that page's assets reach the publisher directly.

## License

No license file yet, which means **all rights reserved** by default. Open an issue if you want to use any of it.
