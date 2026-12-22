# Avgang

Real-time departures from your favourite and nearby public-transport stations
across Norway, for Pebble: train, metro, tram, bus and ferry, with each line's
colour and brand (Ruter, AtB, Skyss, Vy …). In the settings page you pick
favourites, transport types, how many departures and nearby stations to show,
and English, Norwegian Bokmål or Nynorsk. Unofficial, not affiliated with Entur.

A Pebble Alloy project: JavaScript on the watch (Moddable XS) plus
PebbleKit JS on the phone. Departures, nearby stations and station search come
live from the [Entur API](https://developer.entur.org) (`src/pkjs/data.js`).

## Building & running

```sh
pebble build                          # build for all targetPlatforms
pebble install --emulator emery       # install on the emery emulator
pebble install --phone <ip>           # install to a paired phone
```

## Target platforms

Alloy targets the modern Pebble hardware: **emery** (Pebble Time 2) and
**gabbro** (Pebble Round 2). Other platforms are currently not supported.

## Project layout

```
src/embeddedjs/main.js         Watch UI: home, nearby stations, departures
src/embeddedjs/manifest.json   Moddable manifest
src/pkjs/index.js              Phone side: watch protocol, favourites, settings
src/pkjs/data.js               Entur API client (JourneyPlanner v3 + Geocoder v3)
src/config/index.html          Settings page for picking favourites
src/c/mdbl.c                   C glue around the Moddable runtime
package.json                   Project metadata (UUID, platforms, message keys)
wscript                        Build rules — usually no need to edit
```

Open the settings page in the emulator with `pebble emu-app-config --emulator emery`.
It picks favourites, the language (English, Bokmål or Nynorsk), the text size on the watch, and what is shown: transport
types, number of departures, repeat and minimum-time filters, and the Nearby
location, radius and number of stations.
The emulator's GPS position is outside Norway, so "Nearby stations" shows an
error there; to test it, temporarily set `DEBUG_POSITION` in `src/pkjs/data.js`
(and set it back to `null` before committing).

## Data and identification

- Travel data: [Entur](https://developer.entur.org), open under the
  [NLOD licence](https://data.norge.no/nlod/en). Avgang is unofficial and not
  affiliated with Entur; the settings page says so.
- Every request carries `ET-Client-Name: kwillno-avgang` (Entur's
  `<company>-<application>` format; unidentified clients are rate-limited).
  Change `CLIENT_NAME` in `src/pkjs/data.js` if the app or owner changes.
- Author: Kristian Willassen. App UUID: `69fc66d6-fa74-4dc3-865f-e1661e22b4fa`;
  keep it, since a new UUID makes the appstore and watches treat it as a different app.

## Documentation

Full SDK docs and tutorials: <https://developer.repebble.com>
