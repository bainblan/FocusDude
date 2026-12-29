# FocusDude server

A Cloudflare Worker that lets a friend record FocusDude warnings from a link. Recordings wait in an R2 bucket until the
inviter's app collects them.

```bash
npm install
npm run dev     # http://localhost:8787, with storage on your own computer
npm test
```

Make an invite to try, then open the `url` it returns:

```bash
curl -X POST http://localhost:8787/api/invites -d '{"from":"Sam"}'
```

Phones only allow the microphone on `https` pages, so trying it on a phone needs a deployed copy.

## API

An invite's `id` is in the link and only allows recording. Its `key` is for the app, sent as `Authorization: Bearer`.

| Request | Needs the key | Does |
|---|---|---|
| `POST /api/invites` | No | Makes an invite and returns `id`, `key`, `url` and `expiresAt` |
| `GET /api/invites/:id` | No | Says who the invite is from and when it expires |
| `POST /api/invites/:id/lines` | No | Sends a batch of lines (this is what the page uses) |
| `GET /api/invites/:id/lines` | Yes | Lists the batches waiting |
| `GET /api/invites/:id/lines/:batch/:index` | Yes | Downloads one clip |
| `DELETE /api/invites/:id/lines/:batch` | Yes | Deletes a batch once it's collected |
| `DELETE /api/invites/:id` | Yes | Cancels the invite and deletes everything in it |

Limits are in `src/limits.ts`.

## First deploy

The page tells people their recordings are deleted after 30 days. The lifecycle rules below are what does that, so don't
skip them. Invites last longer than recordings so that lines sent on an invite's last day can still be collected.

```bash
npx wrangler r2 bucket create focusdude-lines
npx wrangler r2 bucket lifecycle add focusdude-lines clips clips/ --expire-days 30
npx wrangler r2 bucket lifecycle add focusdude-lines batches batches/ --expire-days 30
npx wrangler r2 bucket lifecycle add focusdude-lines invites invites/ --expire-days 40
npx wrangler deploy
```
