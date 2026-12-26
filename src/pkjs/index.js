// Avgang — phone side (PebbleKit JS).
//
// Protocol (message keys in package.json):
//   watch → phone  { COMMAND, ARG? }
//   phone → watch  { COMMAND, ARG?, DATA }   DATA is a JSON string
//                  { COMMAND, ARG?, ERROR }  ERROR is a message for the user
//
// Commands:
//   config                  → { lang, scale, location } lang: "en", "nb" (bokmål) or "nn" (nynorsk);
//                                                      scale (text size): "small", "normal" or "large";
//                                                      location: false when the user refused the
//                                                      Location permission (the watch hides Nearby)
//   favorites               → [{ id, name, modes }]    modes as text, e.g. "Metro · Bus"
//   nearby                  → [{ id, name, modes, dist }]
//   departures  ARG=stopId  → [{ line, dest, plat, mode, t, c, rt, brand, col?, tcol? }]
//
// The phone also pushes "config" and "favorites" unasked when they change in
// Settings, and "config" when it finds that the Location permission changed. Text for the user (mode names, errors) is in the user's language.
//
// Data comes from Entur via ./data.

var data = require("./data");

var FAVORITES_KEY = "favorites";
var SETTINGS_KEY = "settings";
var LOCATION_KEY = "locationAllowed"; // last known answer, so "config" needs no wait
// New users start with one example favourite; they pick their own in Settings.
var DEFAULT_FAVORITES = [
  { id: "NSR:StopPlace:4029", name: "Stortinget", city: "Oslo", modes: ["metro"] }
];

// Alloy's Message class sends this key when it starts and stays suspended
// (no onWritable) until the phone answers it.
var READY_MESSAGE = 15025;

// ---------------------------------------------------------------------------
// Settings (picked in the settings page). Each value must be one of `choices`.

var SETTINGS = {
  lang: { choices: ["en", "nb", "nn"], fallback: defaultLanguage() },
  scale: { choices: ["small", "normal", "large"], fallback: "normal" }, // text size on the watch
  // Departures
  modes: { list: data.MODE_GROUPS, fallback: data.MODE_GROUPS },  // enabled transport types
  count: { choices: ["auto", 5, 8, 12], fallback: "auto" },         // auto: one per line, 5–12
  repeat: { choices: [0, 10, 15, 30], fallback: 15 },               // minutes; 0 = show repeats
  minTime: { choices: [0, 2, 5, 10], fallback: 0 },                 // hide departures sooner than this (min)
  // Nearby stations
  radius: { choices: [500, 1000, 2000, 5000], fallback: 2000 },     // metres
  nearbyCount: { choices: [4, 6, 8, 10], fallback: 6 }
};
// The most departures the watch gets; more risks its memory (see src/c/mdbl.c).
var MAX_DEPARTURES = 12;
var MIN_AUTO_DEPARTURES = 5;

function defaultLanguage() {
  var lang = (typeof navigator !== "undefined" && navigator.language) || "";
  if (/^nn\b/i.test(lang)) return "nn";
  return /^(nb|no)\b/i.test(lang) ? "nb" : "en";
}

function validSetting(key, value) {
  var spec = SETTINGS[key];
  if (spec.list) {
    return Array.isArray(value) && value.every(function (v) { return spec.list.indexOf(v) >= 0; });
  }
  return spec.choices.indexOf(value) >= 0;
}

function loadSettings() {
  var stored = {};
  try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) {}
  var settings = {};
  Object.keys(SETTINGS).forEach(function (key) {
    settings[key] = validSetting(key, stored[key]) ? stored[key] : SETTINGS[key].fallback;
  });
  return settings;
}

// Merges valid values from `changes`; returns the keys that changed.
function saveSettings(changes) {
  var settings = loadSettings(), changed = [];
  Object.keys(changes || {}).forEach(function (key) {
    if (!SETTINGS[key] || !validSetting(key, changes[key])) return;
    if (JSON.stringify(settings[key]) !== JSON.stringify(changes[key])) changed.push(key);
    settings[key] = changes[key];
  });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  return changed;
}

// ---------------------------------------------------------------------------
// Text in the user's language

var TEXT = {
  en: {
    modes: { train: "Train", metro: "Metro", tram: "Tram", bus: "Bus", ferry: "Ferry",
      funicular: "Funicular", cableway: "Cable car", air: "Plane" },
    errors: { outside: "You're outside Norway", location: "Location unavailable",
      denied: "Location not allowed",
      network: "No connection", timeout: "Entur not responding", entur: "Entur error",
      station: "Unknown station", unknown: "Something went wrong" }
  },
  nb: {
    modes: { train: "Tog", metro: "T-bane", tram: "Trikk", bus: "Buss", ferry: "Båt",
      funicular: "Kabelbane", cableway: "Taubane", air: "Fly" },
    errors: { outside: "Du er utenfor Norge", location: "Finner ikke posisjonen",
      denied: "Posisjon er ikke tillatt",
      network: "Ingen forbindelse", timeout: "Entur svarer ikke", entur: "Feil fra Entur",
      station: "Ukjent stasjon", unknown: "Noe gikk galt" }
  },
  nn: {
    modes: { train: "Tog", metro: "T-bane", tram: "Trikk", bus: "Buss", ferry: "Båt",
      funicular: "Kabelbane", cableway: "Taubane", air: "Fly" },
    errors: { outside: "Du er utanfor Noreg", location: "Finn ikkje posisjonen",
      denied: "Posisjon er ikkje tillaten",
      network: "Inga tilkopling", timeout: "Entur svarar ikkje", entur: "Feil frå Entur",
      station: "Ukjend stasjon", unknown: "Noko gjekk gale" }
  }
};

function text() { return TEXT[loadSettings().lang]; }

// ["train", "bus"] → "Train · Bus"
function modeText(keys) {
  var names = text().modes;
  return (keys || []).map(function (k) { return names[k] || k; }).join(" · ");
}

function errorText(err) {
  var errors = text().errors;
  return errors[err && err.code] || errors.unknown;
}

// ---------------------------------------------------------------------------
// Favourites (stored on the phone; picked in the settings page)

// Stored as [{ id, name, city, modes: [mode keys] }] so the list needs no
// network. Older versions stored bare ids, or modes as English text; both are
// converted when read.
var ENGLISH_MODES = {};
Object.keys(TEXT.en.modes).forEach(function (k) { ENGLISH_MODES[TEXT.en.modes[k]] = k; });

function modeKeys(modes) {
  if (Array.isArray(modes)) return modes.filter(function (k) { return data.MODE_ORDER.indexOf(k) >= 0; });
  return String(modes || "").split(" · ").map(function (m) { return ENGLISH_MODES[m]; }).filter(Boolean);
}

function isStation(s) {
  return s && typeof s.id === "string" && typeof s.name === "string";
}

function cleanStation(s) {
  return { id: s.id, name: s.name, city: s.city || "", modes: modeKeys(s.modes) };
}

function loadFavorites() {
  try {
    var list = JSON.parse(localStorage.getItem(FAVORITES_KEY));
    if (Array.isArray(list)) return list;
  } catch (e) {}
  return DEFAULT_FAVORITES.slice();
}

function saveFavorites(list) {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
}

function getFavorites() {
  var list = loadFavorites();
  if (list.every(isStation)) return Promise.resolve(list.map(cleanStation));
  return Promise.all(list.map(function (s) {
    if (isStation(s)) return s;
    return data.getStation(String(s)).catch(function () { return null; });
  })).then(function (resolved) {
    resolved = resolved.filter(isStation).map(cleanStation);
    saveFavorites(resolved);
    return resolved;
  });
}

// What the watch gets: no city, modes as text
function favoritesForWatch(list) {
  return list.map(function (s) { return { id: s.id, name: s.name, modes: modeText(s.modes) }; });
}

// ---------------------------------------------------------------------------
// Sending to the watch, one message at a time

var outbox = [];
var sending = false;

function send(msg) {
  outbox.push(msg);
  pump();
}

// A send can be rejected when it crosses one from the watch (e.g. at startup,
// when the watch asks for config and favourites back to back), so retry a bit.
var SEND_ATTEMPTS = 3;
var RETRY_DELAY = 300; // ms
// The watch keeps only one unread incoming message: a second one that arrives
// before its JS has read the first overwrites it (Alloy's pebble-appmessage.c),
// even though the phone already got an ACK. So leave a gap between messages.
var MESSAGE_GAP = 150; // ms

function pump() {
  if (sending || !outbox.length) return;
  sending = true;
  var msg = outbox.shift();
  var attempt = 1;
  (function tryOnce() {
    Pebble.sendAppMessage(msg, done, function (e) {
      console.log("sendAppMessage failed (" + msg.COMMAND + ", attempt " + attempt + "): " + JSON.stringify(e && e.error));
      if (attempt++ < SEND_ATTEMPTS) setTimeout(tryOnce, RETRY_DELAY);
      else done();
    });
  })();
  function done() {
    setTimeout(function () {
      sending = false;
      pump();
    }, MESSAGE_GAP);
  }
}

function reply(command, arg, promise) {
  promise.then(function (result) {
    var msg = { COMMAND: command, DATA: JSON.stringify(result) };
    if (arg !== undefined) msg.ARG = arg;
    send(msg);
  }, function (err) {
    if (!(err && err.code)) console.log("Error in " + command + ": " + (err && err.stack || err));
    var msg = { COMMAND: command, ERROR: errorText(err) };
    if (arg !== undefined) msg.ARG = arg;
    send(msg);
  });
}

// ---------------------------------------------------------------------------
// Commands from the watch

function pad(n) { return (n < 10 ? "0" : "") + n; }

function lineKey(d) { return d.line + "|" + d.dest; }

// Which departures the watch shows. `all` is sorted by time.
//  - minTime: drop departures leaving sooner than that (can't make it anyway)
//  - repeat:  within that many minutes, only the first departure of each line
//             (line + destination), so busy stations list more lines
//  - count:   "auto" = one per line, at least 5 and at most 12; else exactly that many
function pickDepartures(all, settings) {
  var now = Date.now() / 1000;
  all = all.filter(function (d) { return d.t - now >= settings.minTime * 60; });

  var auto = settings.count === "auto";
  var lines = {};
  all.forEach(function (d) { lines[lineKey(d)] = true; });
  var limit = auto
    ? Math.min(MAX_DEPARTURES, Math.max(MIN_AUTO_DEPARTURES, Object.keys(lines).length))
    : Math.min(MAX_DEPARTURES, settings.count);

  var picked = [], skipped = [], seen = {};
  all.forEach(function (d) {
    var key = lineKey(d);
    if (seen[key] && d.t - now < settings.repeat * 60) {
      skipped.push(d);
      return;
    }
    seen[key] = true;
    picked.push(d);
  });
  picked = picked.slice(0, limit);

  // Quiet station with few lines: top up with the repeats we skipped.
  if (picked.length < limit && (!auto || picked.length < MIN_AUTO_DEPARTURES)) {
    var want = auto ? MIN_AUTO_DEPARTURES : limit;
    picked = picked.concat(skipped.slice(0, want - picked.length));
    picked.sort(function (a, b) { return a.t - b.t; });
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Location permission. It is optional (package.json): without it the watch
// hides "Nearby stations". The user can change it at any time in the Pebble
// app, so it is checked whenever the watch asks for config, and the watch is
// told when the answer changes.

function locationAllowed() {
  return localStorage.getItem(LOCATION_KEY) !== "false";
}

function setLocationAllowed(allowed) {
  if (allowed === locationAllowed()) return;
  localStorage.setItem(LOCATION_KEY, String(allowed));
  send({ COMMAND: "config", DATA: JSON.stringify(configData()) });
}

function checkLocation() {
  data.locationAllowed().then(setLocationAllowed);
}

function configData() {
  var s = loadSettings();
  return { lang: s.lang, scale: s.scale, location: locationAllowed() };
}

var commands = {
  config: function () {
    setTimeout(checkLocation, 0); // answer now with the last known value
    return configData();
  },
  favorites: function () {
    return getFavorites().then(favoritesForWatch);
  },
  nearby: function () {
    var s = loadSettings();
    return data.getNearby({ radius: s.radius, count: s.nearbyCount, modes: s.modes })
      .then(function (list) {
        setLocationAllowed(true);
        return list.map(function (n) { n.modes = modeText(n.modes); return n; });
      }, function (err) {
        if (err && err.code === "denied") setLocationAllowed(false);
        throw err;
      });
  },
  departures: function (stopId) {
    var s = loadSettings();
    return data.getDepartures(stopId, { modes: s.modes }).then(function (list) {
      return pickDepartures(list, s).map(function (d) {
        var date = new Date(d.t * 1000);
        d.c = pad(date.getHours()) + ":" + pad(date.getMinutes()); // phone-local clock time
        return d;
      });
    });
  }
};

Pebble.addEventListener("ready", function () {
  console.log("Avgang PKJS ready");
});

Pebble.addEventListener("appmessage", function (e) {
  var p = e.payload;

  if (p[READY_MESSAGE] !== undefined) {
    var handshake = {};
    handshake[READY_MESSAGE] = 0; // 0 = no network proxy
    Pebble.sendAppMessage(handshake);
    return;
  }

  var command = p.COMMAND;
  if (command === undefined) return;
  console.log("Watch asked: " + command + (p.ARG !== undefined ? " " + p.ARG : ""));

  var fn = commands[command];
  if (!fn) {
    reply(command, p.ARG, Promise.reject(new Error("Unknown command")));
    return;
  }
  reply(command, p.ARG, Promise.resolve().then(function () { return fn(p.ARG); }));
});

// ---------------------------------------------------------------------------
// Settings page (configPage in package.json → src/config/index.html)
//
//   get                       → { favorites, settings }
//   search { text }           → { stations }   stations: [{ id, name, city, modes: [keys] }]
//   setFavorites { favorites }→ { ok }
//   setSettings { settings }  → { ok, settings }  merges the given keys

Pebble.addEventListener("configmessage", function (e) {
  var msg = e.data || {};

  if (msg.type === "get") {
    getFavorites().then(function (favorites) {
      e.respond({ favorites: favorites, settings: loadSettings() });
    });
  } else if (msg.type === "search") {
    data.searchStations(msg.text, loadSettings().lang).then(function (stations) {
      e.respond({ stations: stations });
    }, function (err) {
      e.respond({ error: errorText(err) });
    });
  } else if (msg.type === "setFavorites" && Array.isArray(msg.favorites)) {
    var list = msg.favorites.filter(isStation).map(cleanStation);
    saveFavorites(list);
    send({ COMMAND: "favorites", DATA: JSON.stringify(favoritesForWatch(list)) }); // update the watch right away
    e.respond({ ok: true });
  } else if (msg.type === "setSettings" && msg.settings) {
    var changed = saveSettings(msg.settings);
    if (changed.indexOf("lang") >= 0 || changed.indexOf("scale") >= 0)
      send({ COMMAND: "config", DATA: JSON.stringify(configData()) });
    if (changed.indexOf("lang") >= 0) {
      // The favourites' mode names change language too
      getFavorites().then(function (list) {
        send({ COMMAND: "favorites", DATA: JSON.stringify(favoritesForWatch(list)) });
      });
    }
    e.respond({ ok: true, settings: loadSettings() });
  } else {
    e.respond({ error: "unknown request" });
  }
});
