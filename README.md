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
one, webcam tracking still works, but only well-known distractions such as TikTok are recognised on screen.

## What sets it off

| Distraction | Default slack | Timer |
|---|---|---|
| A window unrelated to your goal | 1.5 seconds | Red straight away |
| Using your phone | 3 seconds | Yellow, red after 10 more seconds |
| Looking away | 5 seconds | Yellow, then red |
| Looking down, unless you're taking paper notes or a book is in view | 10 seconds | Yellow, then red |
| Leaving | 15 seconds | Yellow, then red |

Warnings come at three levels: Nudge, Annoyed and Furious. Each can hold lines to read aloud, recordings from your
microphone, and sound files.

If it flags a window you do need, click **This is for work** beside the timer.

## Privacy

- Webcam video is analysed on your computer with MediaPipe. It isn't saved or uploaded.
- The app name and title of the window you're using, plus your goals, go to Claude to be judged. That can include
  things like document names and email subjects.
- **Photo checks** are off by default. If you turn them on, webcam stills also go to Claude, about one a minute.
- Your API key is encrypted with your operating system's secure storage.

## How it fits together

| File | Job |
|---|---|
| `src/shared/engine.ts` | Decides green, yellow or red, and when to warn |
| `src/shared/gaze.ts` | Turns face landmarks into looking at the screen, down or away |
| `src/renderer/src/vision.ts` | Runs the webcam models |
| `src/main/session.ts` | Watches the active window and runs a session |
| `src/main/claude.ts` | Prompts and calls to Claude |

`npm test` runs the unit tests and `npm run build` makes a production build.
