# Connecting a platform

Your server talks to the service with `INTEGRATION_KEY`. Your screens never see that key: they get short-lived tokens.
Use your own ids everywhere (`ref`), the service keeps the mapping. URL-encode them in paths.

## 1. Tell it who your stores and people are

```http
PUT /api/integration/tenants/main            {"name":"My Platform","type":"platform"}
PUT /api/integration/tenants/store-42        {"name":"Rose Store"}
PUT /api/integration/tenants/store-42/members/user-7   {"name":"Ali","role":"owner"}
DELETE /api/integration/tenants/store-42/members/user-7
```

All with the header `x-integration-key`. Calls can be repeated safely. Roles: `owner`, `admin`, `agent`, `viewer`.
One person can be a member of several stores. Suspending a store (`"status":"suspended"`) closes its customer chats
and team rooms and keeps its line to the platform open. A removed member loses access on the next request.

## 2. Open the inbox for a signed-in person

```http
POST /api/integration/staff-sessions   {"tenantRef":"store-42","userRef":"user-7"}   ->  {"token":"...","expiresInSec":3600}
```

Send the browser to `https://SERVICE/#token=TOKEN`, or build your own screens on the staff API with `Authorization: Bearer TOKEN`.

## 3. Open a chat for a customer

```http
POST /api/integration/customer-sessions
{"tenantRef":"store-42","customerRef":"customer-9","customerName":"Sara","contextRef":"order-1042"}
```

The answer holds a token for that one conversation. Asking again for the same customer and context returns the same conversation while it is open.
Decide who the customer is on your server, from their account or their private order link, before asking.

```html
<script src="https://SERVICE/widget.js"></script>
<script>SupportChat.open({ token: TOKEN, getToken: () => fetch('/my-chat-token').then((r) => r.text()) })</script>
```

The bubble shows pictures from memory. If your pages set a Content-Security-Policy, allow `blob:` in `img-src`, and the service's address in `script-src`, `connect-src`, `font-src` and `style-src` (which also needs `'unsafe-inline'`). To give the bubble a store's name, colour and logo, see [THEME.md](THEME.md).
A chat that was closed less than a day ago is returned again, so the customer can rate it or go on in it.

## 4. Hear about new messages

Set `WEBHOOK_URL` and `WEBHOOK_SECRET`. Events: `external.opened` and the other `external.*` below, `conversation.created`, `conversation.updated`, `conversation.late`, `rating.received`, `complaint.opened`, `complaint.late`, `complaint.resolved`, `complaint.reopened`, `message.created`.

```json
{"id":"...","type":"message.created","tenantRef":"store-42","assignedToRef":"user-7","participantRefs":[],
 "data":{"conversationId":"...","kind":"customer","senderSide":"customer","sequenceNumber":3,"visibility":"public"}}
```

The text of a message is never in an event. Check `x-support-signature`: HMAC-SHA256 (hex) of `x-support-timestamp + "." + body`
with `WEBHOOK_SECRET`, and refuse old timestamps. An event may arrive twice: keep its `id`. Failed deliveries are tried ten times, further and further apart.

### Phone notifications

For staff there are two ways, and you can use both:

- **From the service itself.** Run `npm run push-keys`, put the pair and `PUSH_CONTACT` in the environment, and serve the service over HTTPS. Each person switches notifications on
  once per device, under ⚙ in the inbox. On an iPhone, Apple allows this only after the page is added to the Home Screen and opened from there; set `PLATFORM_URL` so they can sign in from that icon.
- **From your platform**, with the events above, if your own app already sends notifications.

Customers are notified by your platform: on `message.created` with `senderSide` other than `customer` and `visibility` `public`.

### Ratings

Set `PUBLIC_URL` to the service's own address. A rating link opens without signing in and works once.

```http
POST /api/integration/tenants/store-42/rating-links   {"customerRef":"customer-9","customerName":"Sara","contextRef":"order-1042"}
->  {"rated":false,"url":"https://SERVICE/rate#CODE"}   or   {"rated":true}   when that order was rated
GET  /api/integration/tenants/store-42/rating          ->  {"count":37,"average":4.3,"counts":[1,0,3,9,24]}   the last 12 months, for the store's page
```

Use your platform's own `ref` in place of a store's to ask how its team did. The page wears the store's colour and logo when you give them:
`PUT /tenants/store-42 {"name":"Rose Store","brand":{"color":"#0e6b57","logo":"https://store.example/logo.png"}}`.

## 5. The external section

Send a customer and their order whenever it is placed or changes. Repeating a call is safe.

```http
PUT /api/integration/tenants/store-42/contacts/customer-9
{"name":"Sara","accounts":{"whatsapp":"PHONE","instagram":"USERNAME"},
 "contextRef":"order-1042","facts":{"order_number":"1042","total":"25,000","courier_name":"","delivery_date":"","tracking_link":""}}
```

`facts` fill the ready texts; send only what you have, as people should read it. The answer lists in `skipped` any number that is not valid
or already sits on another card. That never fails the call. Set `DEFAULT_COUNTRY_CODE` if your platform keeps local numbers.

Staff open `https://SERVICE/external#token=TOKEN` with the same token as the inbox.

`GET /api/integration/tenants/store-42/links?text=...` returns links for the store's page, so a customer can write first on the store's own accounts.
The event `external.opened` says that a person opened a message. It is not proof that it was sent.

### Automatic WhatsApp

1. On the service: set `CHANNEL_SECRET`, `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`. In your Meta app, give `https://SERVICE/api/hooks/whatsapp_cloud` as the webhook address
   and subscribe to `messages`, `message_template_status_update` and `template_category_update`.
2. For each store: switch the side on and connect its number. A number belongs to one store.

```http
PUT /api/integration/tenants/store-42   {"name":"Rose Store","sections":{"externalAuto":true}}
PUT /api/integration/tenants/store-42/channels/whatsapp
{"provider":"whatsapp_cloud","accountRef":"PHONE_NUMBER_ID","businessRef":"BUSINESS_ACCOUNT_ID","address":"PHONE","token":"ACCESS_TOKEN"}
```

   The token is stored sealed and never given back. `DELETE` on the same address disconnects.
3. The store sends its ready texts for approval and picks which go out by themselves, under ⚙ in the external section.
4. Report what happens to an order. Repeating a report never sends twice.

```http
POST /api/integration/tenants/store-42/external-events   {"event":"on_the_way","customerRef":"customer-9","contextRef":"order-1042"}
->  {"sent":true,"messageId":"..."}   or   {"sent":false,"reason":"NO_CONSENT","messageId":"..."}
```

   Events: `order_received`, `on_the_way`, `no_answer`, `delivered`. A delivery also asks for a rating, three hours later and in opening hours, when the store switched that text on: the answer holds it under `rating`. When it is not sent, the reason is shown to the store, which can send by hand.

A customer must have agreed to be written to. Tell the service when they did, with the moment they did:
`PUT .../contacts/customer-9 {"name":"Sara","accounts":{"whatsapp":"PHONE"},"consent":{"whatsapp":{"agreed":true,"at":"2027-01-03T10:00:00Z"}}}`.
An agreement older than the customer's "stop" changes nothing.

Events you may hear: `external.received`, `external.failed`, `external.stop_asked`, and `external.stopped` when the app refuses the store's account.
### Automatic Instagram and Messenger

Same idea, with these differences. Set `META_APP_SECRET` and `META_VERIFY_TOKEN` (one Meta app can serve all three). The webhook addresses are `https://SERVICE/api/hooks/instagram_page`
and `https://SERVICE/api/hooks/messenger_page`. Subscribe Instagram to `messages`, `messaging_postbacks`, `messaging_referral` and `messaging_seen`; the Page to `messages`, `message_echoes`,
`messaging_postbacks`, `messaging_referrals`, `message_deliveries` and `message_reads`. Meta must approve the app before people outside your team can write to it.

```http
PUT /api/integration/tenants/store-42/channels/instagram   {"provider":"instagram_page","accountRef":"INSTAGRAM_ACCOUNT_ID","businessRef":"FACEBOOK_PAGE_ID","address":"USERNAME","token":"PAGE_TOKEN"}
PUT /api/integration/tenants/store-42/channels/messenger   {"provider":"messenger_page","accountRef":"FACEBOOK_PAGE_ID","address":"PAGE_USERNAME","token":"PAGE_TOKEN"}
```

- The customer writes first, and answers are free for 24 hours. An event is sent there only inside that time; it is never sent on two apps. Add `"app"` to an event to use one app only.
- To tie a customer's account to their card, give them a link of their own: `GET .../links?customerRef=customer-9`. It works once, for 7 days, for whoever opens it, so send it to that customer only.
- Trying it without an account: connect `"provider":"pretend_instagram"`, then play the customer:
  `POST /api/hooks/pretend_instagram` with your `x-integration-key` and `[{"accountRef":"i1","userRef":"u1","name":"Sara","text":"Hello"}]`.

If you mount the service behind `express.json()`, keep the raw bytes in `req.rawBody`: the webhook's signature covers them.

Each section has its own switch per store: `PUT /tenants/store-42 {"name":"Rose Store","sections":{"internal":true,"externalManual":false}}`.
Leave `sections` out and it stays as it is.

## Next to your platform, or inside it

- **Next to it**: run the service on its own with its own database. Works with a platform in any language.
- **Inside a Node platform**: tables live in their own Postgres schema (`support`), so they can share your database.

```js
import express from 'express';
import pg from 'pg';
import { createApp, loadConfig, startWorker } from 'customer-support-platform';
const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl });
express().use('/support', createApp(pool, config)).listen(3000);
startWorker(pool, config);
```

The database login that runs the migrations needs the right to create roles once (`CREATEROLE`); the service then works as the role `support_app`.
If the service connects with a different login, grant it that role: `GRANT support_app TO your_login`.

## Staff API

| | |
|---|---|
| `GET /api/me`, `GET /api/members` | who am I, who is in my store |
| `GET /api/conversations?kind=&status=&assigned=me&q=&cursor=` | inbox, newest first |
| `POST /api/conversations` | `{"kind":"support","topic":"account"}` or `{"kind":"team","title":"...","participantIds":[...]}` |
| `PATCH /api/conversations/:id` | `status`, `assignedTo`, `escalated` |
| `PUT` or `DELETE /api/conversations/:id/participants/:userId` | who is in a room |
| `GET /api/conversations/:id/messages?after=&before=` | messages by number |
| `POST /api/messages` | `{"conversationId","body","note"}` with an `idempotency-key` header: a retry with the same key is one message |
| `POST /api/conversations/:id/read` | `{"seq":12}` |
| `POST /api/conversations/:id/pictures` | the body is a JPEG up to 2 MB (`?note=1` for an internal note). Send the returned `pictureId` with `POST /api/messages` |
| `GET /api/pictures/:id` | the picture, with the same token |
| `GET /api/conversations/:id/replies` | ready replies filled for this conversation, `missing` names blanks that are left |
| `/api/ready-texts`, `GET` and `PUT /api/hours` | ready replies and opening hours (changes by owner and admins) |
| `POST /api/devices`, `POST /api/devices/remove` | a browser's push subscription |
| `POST /api/external/contacts/:id/messages` | `{"accountId","text"}` or `{"accountId","readyTextId","contextRef"}`, with an `idempotency-key` header |
| `GET` and `PUT /api/external/automatic` | state, daily limit, what goes out by itself |
| `/api/ratings`, `/api/rating-links`, `/api/tickets`, `/api/numbers` | ratings, a new link, complaints, the numbers |
| `/api/knowledge`, `/api/admin/tenants` | articles, stores (platform owner) |
