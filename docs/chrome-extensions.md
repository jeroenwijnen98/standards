# Chrome extensions that reload themselves

Chrome loads our extensions unpacked from the checkout and keeps running the version it loaded, so a pull alone changes nothing. Every extension therefore reloads itself: Productivity Hub's `sandcastle-pull` runs `scripts/after-pull.sh` after a pull, the hook writes a stamp beside the extension's files, and the service worker reloads when the stamp changes.

The hook only runs for a project that has `.sandcastle/main.mts`.

## Building it in

1. **Copy from the closest example.**

   | Extension | Example |
   |---|---|
   | Plain JS, `importScripts` | `kiosk`: `extension/lib/self-reload.js` |
   | Plain JS, ES modules | `free-your-mind`: `extension/self-reload.js` |
   | TypeScript with a build step | `zohero`: `lib/self-reload.ts` |
   | Extension is the repo root | `spoilershield`: `self-reload.js` |

   Take along its test, the wiring in the service worker (a check on start and on a 5-minute alarm) and `scripts/after-pull.sh`, which must be executable. Gitignore `build-stamp.txt`.
2. **Permissions:** `alarms` and `storage` in `manifest.json`.
3. **Stamp:** a hash of the files Chrome loads and nothing else, so a pull that leaves the extension alone reloads nothing. With a build step, build first and hash the output. In a repo that also ships an app, stamp before anything that can exit 75 ("not now").
4. **Write `isBusy()` for this extension.** List what a reload would destroy, and hold it back for each:
   - open popup, options and other extension pages close, unsaved text included
   - work under way in the service worker stops
   - content scripts in open tabs are cut off until the tab is refreshed; spoilershield waits for YouTube tabs to close, because a spoiler could show there
5. **Check it in headless Chromium** on a copy of the extension: load it, change a file and the stamp, and see the new code running with the extension still enabled; then see each `isBusy()` case hold the reload back. Turn Developer mode on in the test profile first.

## What the user does once

Load the extension unpacked, or reload it by hand if Chrome already runs a version without self-reload. Developer mode stays on in `chrome://extensions`: with it off, Chrome disables an unpacked extension that reloads.
