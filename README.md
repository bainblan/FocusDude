# FocusDude

A desktop study buddy that watches you through your webcam and heckles you when you stop working.

Type in what you're working on. When you drift, a round timer with a face pops up in the bottom left corner of your
screen and plays lines recorded by you or your friends, which get angrier the longer you ignore it. Get back to work and
it turns green, then goes away.

The main window opens maximized, with your camera in the middle. White lines trace your face, red dots and lines mark its
features and where your eyes point, and boxes mark any phone or book it spots. The camera
comes on as a preview when you open the app, but nothing is analysed until you start a session. Breaks turn it off. On a
Mac, it stays off until you start your first session, which is when macOS asks if FocusDude can use it.

## Run it

Needs Node 22 or newer.

```bash
npm install     # also downloads Electron and the vision models
npm run dev
```

Claude judges whether each window fits your goal, through FocusDude's server, so there's no key to set up. If the server
can't be reached or the day's AI budget runs out, windows are judged by the words in their titles instead, so expect more
false alarms.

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
microphone, and sound files. FocusDude comes with none, so until you or a friend add some, the timer pops up without a
sound. An empty level plays a line from another one.

## Get yelled at by a friend

On the main screen, make a link and send it to a friend. They record lines in their browser, with no app or account,
and can listen back before sending. FocusDude collects the lines when it opens, when a session starts, or when you come
back to its window. You only find out what they said when you slack off.

A link lasts 7 days and works for up to 10 people at a time.

Web pages count as unrelated unless there's a reason to think they're work. Browsers, media players and chat apps are
judged even when they're only in view beside your work, and so are pop-out videos.

If it flags a window you do need, click **This is for work** beside the timer. FocusDude then accepts pages on the same
subject, or the whole app if it isn't a browser, until the session ends.

## Privacy

- The camera is on while the app is open, except on breaks. Its video is only analysed during a session, on your computer
  with MediaPipe. It isn't saved or uploaded.
- The app name and title of the window you're using, and of browsers, players and chat apps in view, go to Claude to be
  judged, along with your goals. That can include things like document names and email subjects.
- They pass through FocusDude's server, which doesn't store or log them. It keeps a count of checks for a random ID and
  a scrambled form of your network address, to share out the AI fairly, and clears old counts the next day it's used.
- **Photo checks** are off by default. If you turn them on, webcam stills also go to Claude, about one a minute.
- Lines from friends wait on FocusDude's server until your app collects them, or for 30 days at most. Your friend sees
  the name you enter when you make the link.
- The installed app asks GitHub whether there's a new version.

## Make the Windows installer

`npm run installer` puts `FocusDude-Setup-<version>.exe` in `dist/`. It isn't signed, so Windows warns people before they
run it: **More info**, then **Run anyway**.

Installed copies look for a newer version on this repo's Releases page when they open and every 4 hours. They download it
in the background and install it when the app closes. To release one, raise the version, build, and attach these
five files. The website's download buttons use the two without a version in their names, so leaving out the Mac one breaks
its button. It comes from [the Mac build](#make-the-mac-installer):

```bash
npm version patch
npm run installer
cp dist/FocusDude-Setup-0.1.2.exe dist/FocusDude-Setup.exe
cp dist/FocusDude-0.1.2.dmg dist/FocusDude.dmg
gh release create v0.1.2 dist/FocusDude.dmg dist/FocusDude-Setup.exe dist/FocusDude-Setup-0.1.2.exe dist/FocusDude-Setup-0.1.2.exe.blockmap dist/latest.yml
```

Drafts and pre-releases are ignored.

## Make the Mac installer

It can only be built on a Mac, so GitHub does it. Every push to the `mac-installer` branch builds `FocusDude-<version>.dmg`,
which works on both Intel and Apple chips, then opens and uses it on several Macs. Download it from the run's page, under
**Artifacts**. On a Mac with Xcode's command line tools, `npm run installer:mac` does the same.

It isn't signed with an Apple account, so macOS blocks it the first time. People have to allow it in System Settings, under
**Privacy & Security**, with **Open Anyway**. The Mac app can't update itself. It says when a new version is out, and people
download it from the website and give it the Screen Recording permission again. It won't start a session without it.

## How it fits together

| File | Job |
|---|---|
| `src/shared/engine.ts` | Decides green, yellow or red, and when to warn |
| `src/shared/gaze.ts` | Turns face landmarks into looking at the screen, down or away |
| `src/renderer/src/vision.ts` | Runs the webcam models |
| `src/renderer/src/trace.ts` | Draws what the models found over the video |
| `src/main/session.ts` | Watches the active window and runs a session |
| `src/main/openWindows.ts` | Reads the titles of open windows, with `mac/windows.swift` on a Mac |
| `src/main/judge.ts` | Asks the server what Claude thinks |
| `src/main/updates.ts` | Keeps the installed app up to date |
| `src/main/friends.ts` | Makes invite links and collects friends' lines |
| `server/` | The recording page, and the prompts and calls to Claude, on Cloudflare ([details](server/README.md)) |

`npm test` runs the unit tests and `npm run build` makes a production build. To use a local copy of the
server, set `FOCUSDUDE_SERVER=http://localhost:8787`.
