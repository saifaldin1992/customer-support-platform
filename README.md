# Customer Support Platform

A standalone messaging service for platforms that host many stores. It runs next to any platform, or inside a Node one,
and belongs to none of them. It has two sections, each usable without the other:

- **Internal (الداخلية)**: private messaging between the people of the platform. This is what the code does today.
- **External (الخارجية)**: messaging apps such as WhatsApp, Instagram and Messenger, by hand or automatic. Next to be built.
  Each app will be its own piece behind one common shape, so adding one does not change the rest.

## Internal

| Who talks | Conversation kind | Who can read it |
|---|---|---|
| Customer and store | `customer` | that customer, and the store's people |
| Platform and store owner | `support`, topic `account` | the store's owner, the platform's owner and admins |
| Platform and store managers | `support`, topic `operations` | the store's owner and admins, staff they add, the platform's staff |
| People of one store, or of the platform | `team` | only the people in the room or direct line |
| Customer and platform | an escalated `customer` chat | opens to the platform's staff when the store escalates it |

Stores never see each other. These rules are enforced by Postgres row level security (`db/002_rls.sql`), not only by the code.

## Run it

Needs Node 20 or later and Postgres 16.

```bash
cp .env.example .env      # then fill the three secrets
npm install
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/support
npm run migrate -- --seed # --seed adds demo people, for local use only
npm run dev
```

With `ALLOW_DEMO_LOGIN=true` in `.env`, open http://localhost:3000 and enter as a store owner, a staff member or the platform owner.

## Connect a platform

See [docs/INTEGRATION.md](docs/INTEGRATION.md): tell the service who the stores and people are, ask for a token, open the inbox or the chat bubble.

## Test

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

The tests create and drop their own databases. Without a Postgres they fail; they are never skipped.

## What it does today

Conversations of every kind above, internal notes, assignee, unread counts, search by customer, order or title, late-reply marking,
tickets, knowledge articles, signed events to the host platform, an audit trail, and screens for phone and desktop (inbox, stores, chat bubble).

Not built yet: images and files, live delivery (screens ask every few seconds), phone notifications, saved replies, message search,
business hours, ratings, reports, data export and deletion, English and Kurdish screens.

## Layout

- `db/` schema, access rules, demo data
- `src/` the service. `src/app.js` is the HTTP surface, `src/modules/` one file per area, `src/worker.js` background work
- `public/` the inbox, the stores page and the chat bubble
- `tests/` run against a real Postgres
- `docs/history/` review notes and checklists from the first version, kept as they were. `docs/spec/` designs that are not built yet
