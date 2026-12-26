---
alwaysApply: true
---

## Project Overview

Avgang is a Pebble Alloy app showing departures from Entur (Norway's national transit data): JavaScript on the watch (Moddable XS, `src/embeddedjs/`) plus PebbleKit JS on the phone (`src/pkjs/`). It targets emery and gabbro only.

## Supported Platforms

The app targets multiple Pebble watch models:
- aplite (Pebble classic)
- basalt (Pebble Time)
- chalk (Pebble Time Round)
- diorite (Pebble 2)
- emery (Pebble Time 2)
- flint (Pebble 2 Duo)
- gabbro (Pebble Round 2)

Alloy (embedded JavaScript) projects run on emery and gabbro only.

## Commands

```bash
# Build the app for all platforms
pebble build

# Clean build artifacts
pebble clean

# Install the app on specific emulator
pebble install --emulator basalt

# Screenshot the running emulator
pebble screenshot --scale 6 --no-open screenshot.png
```

If you need more information on the `pebble` command or a sub-command, append `--help`.

## Verify your work

After every change, build, install, look at the result and read the logs. Do not stop at a successful build.

```bash
pebble build
pebble install --emulator emery --logs   # streams APP_LOG output; Ctrl-C once the app is up
pebble screenshot --scale 6 --no-open screenshot.png   # then view screenshot.png
pebble emu-button click select                          # drive the app
pebble screenshot --scale 6 --no-open screenshot.png   # check the new state
```

`pebble logs --emulator emery` streams until Ctrl-C, so run it in a second terminal or in the background while you interact with the app, and stop it before moving on.

Only keep a connection open (`pebble logs`, `--logs`) while you actually need its output. On a physical watch (`--phone` / `--cloudpebble`), an open log stream keeps Bluetooth active and drains the battery of the watch and phone. Leave out `--logs` when you only need to install, and stop any log stream as soon as you have what you need.

Repeat with `--emulator <platform>` for each platform in `targetPlatforms` in package.json. Round displays (chalk, gabbro) and the smaller aplite/diorite screens need their own check.

### Headless Environments

If you're running in an environment without a window server (e.g., headless Linux, Docker, CI), you must add `--vnc` to **all commands that interact with the emulator**. This includes app installs, screenshots, button presses, and any `emu-*` commands:

```bash
pebble install --emulator basalt --vnc
pebble screenshot --vnc --scale 6 --no-open screenshot.png
pebble emu-button --emulator basalt --vnc click select
```

The `--vnc` flag enables a VNC-based display backend that doesn't require X11.

## Project Structure

```
src/embeddedjs/main.js        - Watch JS: screen stack (home / nearby / departures), Poco drawing, buttons, Message client
src/embeddedjs/manifest.json  - Moddable manifest; list every imported JS module here
src/pkjs/index.js             - Phone JS: message protocol, favourites storage, settings-page handler
src/pkjs/data.js              - Entur client: JourneyPlanner v3 GraphQL (departures, nearest stops) + Geocoder v3 (station search)
src/config/index.html         - Settings page (configPage), bundled in the pbw; picks/orders favourites
src/c/mdbl.c                  - C glue that starts the Moddable runtime; sets the JS heap sizes
package.json                  - messageKeys, usesPermissions (Internet limited to api.entur.io, optional Location for Nearby; each with a reason, shown on the store page), capabilities (configurable), configPage
```

## Architecture

- Watch ↔ phone protocol (documented at the top of `src/pkjs/index.js`): watch sends `{COMMAND, ARG?}`; phone replies `{COMMAND, ARG?, DATA}` with DATA a JSON string, or `{COMMAND, ARG?, ERROR}`. Commands: `config` (→ `{lang, scale, location}`), `favorites`, `nearby`, `departures` (ARG = stop id).
- The phone pushes `favorites` unasked when they change in the settings page, `config` when the language or text size changes, and `favorites` too when the language changes; the watch caches both in `localStorage` so the home screen shows instantly, in the right language, on launch.
- Language (English `en`, Norwegian Bokmål `nb`, Norwegian Nynorsk `nn`): the watch's own texts are in `TEXTS` in `main.js`; mode names and error messages are made on the phone (`TEXT` in `index.js`); the settings page has its own `TEXT`. Add new user-facing text in all three languages (each table must have the same keys). The default follows the phone's language (`nn` → Nynorsk, `nb`/`no` → Bokmål, else English). `data.js` stays language-free: stations carry mode keys (`["train","bus"]`) and errors carry a `code`.
- Settings (one object in the phone's `localStorage` under `settings`, defined and validated by `SETTINGS` in `index.js`): `lang`; `scale` (text size on the watch: small / normal / large; sent with `lang` in `config`, applied by `applyScale()` from `LAYOUTS` in `main.js`, which holds every size-dependent font and dimension); departures: `modes` (enabled groups train/metro/tram/bus/ferry/other, sent to Entur as `whiteListedModes` / `filterByModes`), `count` (auto = one per line 5–12, or 5/8/12; never more than 12 for the watch's memory), `repeat` (minutes within which each line is shown once), `minTime` (hide departures leaving sooner); nearby: `location`, `radius`, `nearbyCount`. Only things that change which stations/departures are shown are settings, not formatting.
- The watch's `Message` keeps only one unread incoming message; one that arrives before the watch JS has read the previous one overwrites it, although the phone already got an ACK. `index.js` therefore sends one message at a time with a 150 ms gap (`MESSAGE_GAP`). Keep that when adding pushes.
- The phone must answer Alloy's startup handshake (message key 15025, READY_MESSAGE) or the watch's `Message` never becomes writable. Keep that handler in `src/pkjs/index.js`.
- Settings page ↔ phone: the page calls `Pebble.sendMessage("pkjs", {type: "get" | "search" | "setFavorites" | "setSettings"})`; `index.js` answers in its `configmessage` listener via `e.respond()`. Station search goes to Entur's Geocoder v3 (`q`, `limit`, `layers=stopPlace`; it answers 400 to unknown parameters, and v1/v2 are deprecated).
- Favourites are stored on the phone as full station objects `{id, name, city, modes: [mode keys]}` (no network needed for the home screen); older formats (bare ids, modes as English text) are converted when read.
- Data comes live from Entur (`ET-Client-Name: kwillno-avgang` header on every request: `<company>-<application>`, required by Entur; keep it in `CLIENT_NAME` in `data.js`). Departures carry the line's brand (`brand`: Entur's authority, e.g. Ruter, AtB, Skyss, Vy; not the operator such as Unibuss) and, when Entur has one, its colour (`col`/`tcol`, "RRGGBB"); Ruter and Vy lines have colours, AtB and Skyss mostly do not, so the watch falls back to a colour per mode. The watch rounds colours to its 64-colour palette.
- Location is an optional permission. The phone can only find out by asking for a position (`locationAllowed()` in `data.js`: false only on PERMISSION_DENIED). It answers `config` at once with the last known value (`locationAllowed` in its `localStorage`), then checks again and pushes `config` if the answer changed; a Nearby request refused with `denied` does the same. Without location the watch hides the "Nearby stations" row, and with no favourites either it shows `noStationsHome` (choose stations in Settings, or allow location). The emulator always grants location: to test a refusal, temporarily set `DEBUG_LOCATION_DENIED = true` in `data.js` and set it back to `false` before committing.
- "Nearby" uses the phone's GPS. The emulator's GPS position is outside Norway (Entur answers OUTSIDE_BOUNDS, shown as "You're outside Norway"); to test Nearby there, temporarily set `DEBUG_POSITION` in `data.js` (e.g. `{ lat: 59.9134, lon: 10.7433 }`, Stortinget) and set it back to `null` before committing. There are no user-facing test locations.
- New users start with one example favourite, Stortinget (`DEFAULT_FAVORITES` in `index.js`).
- JS memory on the watch is tight. The default XS heap (~18 KB slots) ran out on busy stations, so `src/c/mdbl.c` sets stack 6144 / slot 32768 / chunk 24576 (about 30 KB app memory left). The firmware rejects a creation record that sets slot/chunk without stack. Add `kModdableCreationFlagLogInstrumentation` to log usage.
- Watch screens are objects on a stack; `back` is only captured (a second `Button`) while below the home screen, so back on home exits the app.
- `data.js` functions return Promises in the shapes documented at its top; keep those shapes if the data source changes.
- The app is named "Avgang" on purpose: it is unofficial, and the settings page says it is not affiliated with Entur and credits Entur's data (NLOD). Don't rename it to "Entur".
- The settings page's privacy note (`privacy` in its `TEXT`) says the app talks only to Entur's API (`api.entur.io`) and stores favourites/settings only on the phone and watch. If you add any other network request or data store, update that text in all three languages, and add the new host to `usesPermissions` in package.json (the phone app only lets the JS reach declared domains; the store lists them under Permissions).

## Testing in the emulator

- `pebble emu-app-config --emulator emery` opens the settings page in a browser, served by the emulator with the `Pebble.sendMessage` bridge.
- Emulator button clicks can occasionally be dropped or doubled, especially right after killing a `pebble logs` session. If navigation looks wrong, check the watch logs before assuming an app bug.

## SDK Documentation

The full Pebble SDK documentation is available at https://developer.repebble.com.

An index of every page is at https://developer.repebble.com/llms.txt. Use it to discover what's available. Every page also has a Markdown version: append `.md` to any documentation URL to fetch plain Markdown instead of HTML (e.g. `https://developer.repebble.com/guides/events-and-services/buttons.md`). Prefer the `.md` form when reading docs.

Main Categories:
- Tutorials - Step-by-step learning (C watchface tutorial in 5 parts, advanced topics)
- Developer Guides - Comprehensive reference organized by topic

Key Sections:
- App Resources - Images, fonts, vector graphics, 256 resource limit
- User Interfaces - Layer hierarchy, TextLayer, MenuLayer, round vs rectangular displays
- Events & Services - Buttons, accelerometer, compass, health data, background workers
- Communication - Bluetooth AppMessage, PebbleKit JS/Android/iOS integration
- Graphics & Animations - Drawing APIs, property animations, vector graphics
- Debugging - App logs, GDB, common errors and solutions
- Best Practices - Multi-platform support, battery conservation, modular architecture
- Design & Interaction - Glance-first design, one-click actions, platform guidelines
- App Store Publishing - Submission requirements, assets, analytics

Key Entry Points:
- https://developer.repebble.com/tutorials/watchface-tutorial/part1 - C development start
- https://developer.repebble.com/guides/events-and-services/buttons - Button handling
- https://developer.repebble.com/guides/user-interfaces/layers - UI foundations

## Development Best Practices

- Whenever making changes, run `pebble screenshot --scale 6 --no-open screenshot.png` and view the screenshot to make sure it's what the user requested. If not, make more changes until it does what it's supposed to.

## Emulator Button Control

Control emulator buttons programmatically with `pebble emu-button`:

```bash
# Click a button (press and release)
pebble emu-button click select

# Long press (e.g., 2 seconds to exit app)
pebble emu-button click back --duration 2000

# Repeat clicks (e.g., scroll down 5 times)
pebble emu-button click down --repeat 5

# Faster repeat interval
pebble emu-button click up --repeat 3 --interval 100
```

**Actions:**
- `click` - Press then release (use `--duration` for long press)
- `push` - Hold button down (use `release` to let go)
- `release` - Release all buttons

**Buttons:** `back`, `up`, `select`, `down`

**Best Practices:**
- Use `click` for normal navigation and selection
- Use `click --duration 2000` for long press (e.g., back button to exit)
- Use `--repeat` to scroll through menus instead of multiple commands
- After making UI changes, take a screenshot to verify the result

## AI Interaction Guidelines

- When given an image of a watchface to replicate, describe the target watchface in precise detail. Note every visual element present, as well as size, alignment, font weight, spacing, and location.

## AI Code Review Guidelines

- Once you think you've fulfilled the user's request, ask yourself if you see any issues with the current screenshot, and if there are any differences between the screenshot and the reference image or the user's description. If so, fix them.