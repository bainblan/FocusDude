# FocusDude server

A Cloudflare Worker with two jobs. It asks Claude the app's questions, so the API key never leaves the server, and it lets
a friend record warnings from a link. Recordings wait in an R2 bucket until the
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

To try the AI locally, put `ANTHROPIC_API_KEY=...` in a file called `.dev.vars`, which git ignores.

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

`POST /api/ai/plan`, `/window` and `/photo` answer the app's questions. They need an `X-Install` header with a random ID.

`node eval/windows.mjs` scores the live answers on 100 example windows, for a cent or two. Run it after changing the model
or the prompts.

## What it can cost

`DAILY_BUDGET_USD` in `wrangler.jsonc` is the most all users together can spend on Claude in a day (UTC). Checks already
under way when it runs out still finish, so it can be passed by a few cents. After that, the app matches words instead.
Limits per person and per network are in `src/limits.ts`. Set a spend limit in the Claude Console too, as a backstop. If
you change the model in `src/ai.ts`, update the price beside it.

## First deploy

The page tells people their recordings are deleted after 30 days. The lifecycle rules below are what does that, so don't
skip them. Invites last longer than recordings so that lines sent on an invite's last day can still be collected.

```bash
npx wrangler r2 bucket create focusdude-lines
npx wrangler r2 bucket lifecycle add focusdude-lines clips clips/ --expire-days 30
npx wrangler r2 bucket lifecycle add focusdude-lines batches batches/ --expire-days 30
npx wrangler r2 bucket lifecycle add focusdude-lines invites invites/ --expire-days 40
npx wrangler deploy
npx wrangler secret put ANTHROPIC_API_KEY   # paste the key when asked
```
