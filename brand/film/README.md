# The Caelza commercial

A 62-second film: the constellation becomes the bolt, the app's first run, a
first conversation, Home, the Body, the looks, Ether Hollow, the app icon and
the lockup. Every phone screen in it is the real dashboard, filmed while it ran.

It comes in three cuts from one timeline: 16:9 (1920 × 1080), 9:16
(1080 × 1920, `film.html?v`: the phone is the hero and the titles sit above
it), and a 34-second 9:16 cut made of whole bars lifted from the film.

```
brand/film/
├── capture/start.sh     the app for filming: a Runtime release, a throwaway config, the mock proxy
├── capture/mock-llm.js  a scripted OpenAI-compatible model on :8080 (where the llamacpp provider looks)
├── capture/script.json  what the model answers (the agent's lines in the two chats)
├── capture/rec.js       the recorder: Playwright + CDP screencast at 390 wide, tap ripples, frames at 30 fps
├── capture/scenes.js    the seven scenes: setup, chat, phone, home, where, looks, town
├── film.html, film.js   the film: one page, one GSAP timeline; window.seek(t) draws any moment
├── render.js            seeks frame by frame and screenshots (or: node render.js stills 7.5,21)
├── score.py             the score, synthesized with numpy (100 BPM, D minor; cuts sit on bar lines)
└── build.sh             assets → score → 1,872 frames → out/*.mp4 (`./build.sh vertical` for the 9:16 pair)
```

## What is real and what is staged

- **Real:** the Runtime binary and its dashboard (a release build), the first-run
  flow, the agent's persona files, the streaming chat, the looks customizer.
- **Staged:** the agent's replies come from `capture/script.json`, not from a
  model, so the chat lines are written, and no memory or device tool ran behind
  them. The Mind and Body numbers (beliefs, battery, paired phones) are the
  canned answers of `runtime/tools/phone-shots/mock-proxy.js`.

The film's claims are the README's: on your own hardware, free to start, no
account or API key, long-term memory, nothing changes without your yes.

## Make it again

Needs Node 22, Playwright with a Chromium, Python 3 with numpy and Pillow, ffmpeg.

```sh
# 1. film the app (skip if rec/ is already there)
CAELZA_DIR=~/caelza-0.8.12-x86_64-unknown-linux-gnu capture/start.sh fresh
node capture/scenes.js setup
CAELZA_DIR=~/caelza-0.8.12-x86_64-unknown-linux-gnu capture/start.sh     # restart: clears the reload banner
node capture/scenes.js chat,phone,home,where,looks,town

# 2. compose, render, encode
./build.sh             # out/caelza-commercial.mp4
./build.sh vertical    # out/caelza-commercial-9x16.mp4 and -9x16-34s.mp4
```

`rec/`, `assets/`, `frames/`, `frames-v/` and `out/` are generated and git-ignored. A new
recording changes its length a little: `render.js` reads the frame counts from
`rec/*.json`, and the timing of each scene (film seconds → recording seconds)
is the `RECS` table in `film.js`.
