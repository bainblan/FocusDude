# FocusDude

A desktop study buddy that watches you through your webcam and heckles you when you stop working.

Type in what you're working on. When you drift, a round timer with a face pops up in the bottom left corner of your
screen and starts talking, and it gets less polite the longer you ignore it. Get back to work and it turns green, then
goes away.

## Run it

Needs Node 22 or newer.

```bash
npm install     # also downloads Electron and the vision models
npm run dev
```

Paste a [Claude API key](https://platform.claude.com/settings/keys) into Settings, or set `ANTHROPIC_API_KEY`. Without
one, webcam tracking still works, but windows are judged by the words in their titles, so expect more false alarms.

## What sets it off

| Distraction | Default slack | Timer |
|---|---|---|
| A window unrelated to your goal | 1.5 seconds | Red straight away |
| Something neither work nor clearly a distraction, such as email or YouTube's home page | 45 seconds | Yellow, then red |
| Using your phone | 3 seconds | Yellow, red after 10 more seconds |
| Looking away | 5 seconds | Yellow, then red |
| Looking down, unless you're taking paper notes or a book is in view | 10 seconds | Yellow, then red |
| Leaving | 15 seconds | Yellow, then red |

Warnings come at three levels: Nudge, Annoyed and Furious. Each can hold lines to read aloud, recordings from your
microphone, and sound files.

## Get yelled at by a friend

On the Warnings page, make a link and send it to a friend. They record lines in their browser, with no app or account,
and can listen back before sending. FocusDude collects the lines when it opens, when a session starts, or when you come
back to its window. You only find out what they said when you slack off.

A link lasts 7 days and works for up to 10 people at a time.

Web pages count as unrelated unless there's a reason to think they're work. Browsers, media players and chat apps are
judged even when they're only in view beside your work, and so are pop-out videos.

If it flags a window you do need, click **This is for work** beside the timer. FocusDude then accepts pages on the same
subject, or the whole app if it isn't a browser, until the session ends.

## Privacy

- Webcam video is analysed on your computer with MediaPipe. It isn't saved or uploaded.
- The app name and title of the window you're using, plus your goals, go to Claude to be judged. That can include
  things like document names and email subjects.
- **Photo checks** are off by default. If you turn them on, webcam stills also go to Claude, about one a minute.
- Lines from friends wait on FocusDude's server until your app collects them, or for 30 days at most. Your friend sees
  the name you enter when you make the link. Nothing else about you is sent there.
- Your API key is encrypted with your operating system's secure storage.

## How it fits together

| File | Job |
|---|---|
| `src/shared/engine.ts` | Decides green, yellow or red, and when to warn |
| `src/shared/gaze.ts` | Turns face landmarks into looking at the screen, down or away |
| `src/renderer/src/vision.ts` | Runs the webcam models |
| `src/main/session.ts` | Watches the active window and runs a session |
| `src/main/claude.ts` | Prompts and calls to Claude |
| `src/main/friends.ts` | Makes invite links and collects friends' lines |
| `server/` | The recording page and its server, on Cloudflare ([details](server/README.md)) |

`npm test` runs the unit tests and `npm run build` makes a production build. To use a local copy of the
server, set `FOCUSDUDE_SERVER=http://localhost:8787`.
