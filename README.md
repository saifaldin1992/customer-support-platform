# Customer Support Platform

A standalone messaging service for platforms that host many stores. It runs next to any platform, or inside a Node one,
and belongs to none of them. It has two sections, each usable without the other:

- **Internal (الداخلية)**: private messaging between the people of the platform. At `/`.
- **External (الخارجية)**: reaching customers on WhatsApp, Instagram and Messenger. At `/external`. By hand: pick a customer,
  pick a ready text, and the app opens on your own phone. Automatic: the service itself sends and receives, all apps in one inbox.
  Each app is one file in `src/apps/`, so adding one does not change the rest.

## Internal

| Who talks | Conversation kind | Who can read it |
|---|---|---|
| Customer and store | `customer` | that customer, and the store's people |
| Platform and store owner | `support`, topic `account` | the store's owner, the platform's owner and admins |
| Platform and store managers | `support`, topic `operations` | the store's owner and admins, staff they add, the platform's staff |
| People of one store, or of the platform | `team` | only the people in the room or direct line |
| Customer and platform | an escalated `customer` chat | opens to the platform's staff when the store escalates it |

Stores never see each other. These rules are enforced by Postgres row level security (`db/002_rls.sql`), not only by the code.

Made for daily work:

- **Pictures** from the customer and the store. They are redrawn before sending, so the place where a photo was taken stays on the phone, and they are kept in the database under the same access rules as messages.
- **Ready replies**, filled from the conversation and still editable. Nothing is sent until a person sends it.
- **Phone notifications** for staff, without the text of the message. They go to whoever is responsible, and only to people who may open the conversation.
- **Opening hours**: one automatic reply while the store is closed, and the night does not count as a late reply.
- **Rating**: one question to the customer after a conversation is closed.
- **Who else is here**: staff see a colleague who has the same chat open, and how far the customer has read.
- **An assistant before a person**, off until a store switches it on. It works with buttons: my orders, delivery, cancel an order, I have a problem, talk to a person. It shows only what your platform sent about that customer's own orders, and the store's own published answers. It never cancels, promises or guesses: it passes the customer to a person with a line saying what they want, and it does so by itself after two questions it cannot answer.
- **Blocking**: a store can stop a customer from writing to it. The customer still reads what was said, and other stores are not told.
- **Reporting a message**: a customer or a store reports one message. The platform's team sees that message alone, not the conversation, and removes it or leaves it.
- **Announcements** from the platform's owner to every store, or to groups your platform names (a city, a plan), with who has read them.
- **Mail about an unread message**, after half an hour: who wrote and where to open it, never what was written. Off until `MAIL_SENDER` is set. Your platform sends it, or another sender is one file in `src/mail/`.
- **Erasing a customer** when their account is deleted: their chats, pictures and cards go. What stays has no name and no words: the score of a rating, the number of a complaint.
- **Arabic, English and Kurdish (Sorani)**: the screens, the bubble, the ready texts, the automatic replies and the notifications. Each person picks their own; a store has one for its customers.

## Orders in the chat

The platform still owns every order: products, prices and stock stay there. The service keeps what it is told, in both sections.

- **My orders**: a button that is always in the customer's bubble. Delivered, not delivered, and cancelled or returned; each one opens with how far it is, what it holds, the price, and why it was cancelled. A note marked for the store alone is never sent to the customer's side.
- **News by itself**: when an order's state changes, a line goes into the customer's private chat, and the store's ready text goes out on WhatsApp, Instagram or Messenger where it switched that on. The store chooses which changes are told. Old orders brought over tell nobody.
- **A link to follow an order** (`PUBLIC_URL`), for customers on the apps. It shows the state and not whose order it is. With the notification keys set, the customer can have their own phone ring when it changes.
- **The customer's orders beside the chat**: the one on its way on top, all of them with counts and the sum of what was delivered, and a button that writes an order's state into the reply.
- **A new order from the chat** (`ORDER_DESK`): products searched in your platform, the recipient's number taken from what the customer wrote, and a warning when an order of theirs has not arrived yet. Your platform makes it. A lost answer and a second press are one order.
- **Passing a customer to a colleague**, in the external section as in the internal one: they get a notification, and the card says who passed it to whom.

`ORDER_DESK=pretend` tries all of it with made-up products.

## Ratings, complaints and numbers

One page for both sections, at `/ratings`, `/complaints` and `/numbers`.

- **Two things are rated, and never mix**: a store, by its customer, and the platform's own service, by a merchant or a customer who talked with its team. A store does not see what was said about the platform's team.
- **Rating link** (`PUBLIC_URL`): opens without signing in, works once, ends after 30 days, wears the store's colour, and shows nothing about the order or the customer. Staff send it from a chat or a customer's card, or it goes out by itself three hours after the delivery, to a customer who agreed.
- **Ratings page**: the average, the comments, a reply. The platform's owner sees every store's score and words, not whose they are. Nobody can change a score, not even through the service: the database refuses.
- **Complaints**: a number, one person responsible, a date and an outcome that is told to the customer. A rating of 1 or 2 opens one by itself.
- **Numbers**: first reply, replies on time, how long a question takes, customers who came back, satisfaction. Minutes count only while the store is open.

## External, by hand

- One card per customer with their number and accounts. The same number is never on two cards; staff decide when two cards are one person.
- Ready texts fill themselves from the order (name, number, total, courier, date, tracking link). A blank with no value cannot be sent.
- WhatsApp opens with the text written. Instagram and Messenger links cannot carry a text, so it is copied for pasting.
- The log says who opened which message and when. It never claims a message was sent or arrived: a link cannot know. The person may say so.
- A store's customers are visible to that store only, never to the platform's staff.

To add an app, write a file like `src/apps/instagram.js` and list it in `src/apps/index.js`.

## External, automatic (WhatsApp, Instagram, Messenger)

Off for every store until switched on (`externalAuto`), because the app charges for messages. The manual side works with or without it.

- **Receiving**: a customer's message or picture opens their card, and staff answer from there.
- **Answering**: any text for 24 hours after the customer last wrote, which is the apps' rule. After that, on WhatsApp only a ready text it approved; Instagram and Messenger have none, so staff write from their own phone or wait.
- **One customer, several apps**: Instagram and Messenger show no phone number, so a link made for one customer brings their account to their card. An account that staff had already typed is recognised by its name.
- **Answered elsewhere**: a reply given from Instagram or Messenger itself is shown here too. A message the customer takes back is erased.
- **By itself**: when your platform reports an event such as "on the way", the store's text for it goes out once, on one app: free where the customer is talking to the store now, otherwise by WhatsApp's approved text.
- **Agreement**: nobody is written to first without their agreement on record, and "stop" is obeyed at once.
- **Cost**: a daily limit per store, a count of charged messages, and a text that WhatsApp prices as advertising is never sent unseen.
- **When something is wrong**: a message that may not go is kept with the reason, for a person to send by hand. If the connection breaks while sending, the message is marked unknown and never sent twice.

It was built from Meta's documentation (December 2026) and tested against a stand-in for Meta. It has not yet run against a real account on any of the three.
To see it without an account, set `PRETEND_PROVIDER=true` and `CHANNEL_SECRET`, and connect a store with `"provider":"pretend"`, `pretend_instagram` or `pretend_messenger` (see docs/INTEGRATION.md).

Another app or another way to reach WhatsApp is one file in `src/providers/`.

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
pictures, ready replies, phone notifications, opening hours, the assistant, blocking and reports, announcements, mail about unread messages, ratings, complaints, numbers, answers, customer cards, ready texts and app links, automatic WhatsApp, Instagram and Messenger, erasing a customer, orders in the chat, three languages, signed events to the host platform, an audit trail,
and screens for phone and desktop (internal, external, stores, chat bubble).

Not built yet: sending pictures on WhatsApp, Instagram and Messenger, files other than pictures, voice messages, live delivery (screens ask every few seconds), search inside messages, data export.

Not tried yet: a real phone, a real account on any of the three apps, real mail, heavy use. The Kurdish was written without a native speaker and needs one to read it before customers see it.

## Layout

- `db/` schema, access rules, demo data
- `src/` the service. `src/app.js` is the HTTP surface, `src/modules/` one file per area, `src/worker.js` background work
- `src/lang/` and `public/lang/` the words in each language. `src/mail/` who sends mail, `src/providers/` who sends on the apps, `src/orders/` who makes an order
- `public/` the screens and the chat bubble; `public/theme/` their look, replaceable with `THEME_DIR` (docs/THEME.md)
- `tests/` run against a real Postgres
- `docs/history/` review notes and checklists from the first version, kept as they were. `docs/spec/` designs that are not built yet
