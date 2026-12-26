// Entur transit data (https://developer.entur.org).
//
//   JourneyPlanner v3 (GraphQL): departures, nearest stops, stop details
//   Geocoder v3:                 station search for the settings page
//
// The data is open under the Norwegian Licence for Open Government Data (NLOD).
//
// Every function returns a Promise of these shapes (no language-dependent text:
// index.js formats mode names and error messages):
//
//   Station:   { id, name, city, modes }         modes: mode keys, e.g. ["metro", "bus"]
//   Nearby:    { id, name, modes, dist }         dist in metres
//   Departure: { line, dest, plat, mode, t, rt, brand, col, tcol }
//              t = expected departure, epoch seconds; rt = real-time data;
//              brand = who runs the service for the public (Entur's
//              "authority": Ruter, AtB, Skyss, Vy …); col / tcol = line colour and text colour as
//              "RRGGBB" (missing when the line has none, e.g. most AtB/Skyss lines)
//
//   locationAllowed() → boolean (false when the user refused the Location permission)
//
// Failures reject with an Error whose `code` is one of ERRORS below.

// Entur asks every client to identify itself: "<company>-<application>".
// Unidentified clients get strict rate limits or are blocked.
var CLIENT_NAME = "kwillno-avgang";
var JOURNEY_PLANNER = "https://api.entur.io/journey-planner/v3/graphql";
var GEOCODER = "https://api.entur.io/geocoder/v3"; // v1/v2 deprecated since 12 June 2026
var REQUEST_TIMEOUT = 10000; // ms; the watch gives up after 15 s

// Developer aid: the emulator's GPS position is outside Norway, so to test
// "Nearby" there, set a fixed position here, e.g. { lat: 59.9134, lon: 10.7433 }
// (Stortinget). Must be null in anything you commit or publish.
var DEBUG_POSITION = null;
// Developer aid: the emulator always grants location, so set this to true to
// test how the app behaves when the user has refused the Location permission.
// Must be false in anything you commit or publish.
var DEBUG_LOCATION_DENIED = false;

// "denied": the user has not allowed the app to use location.
var ERRORS = ["outside", "location", "denied", "network", "timeout", "entur", "station"];
exports.ERRORS = ERRORS;

function fail(code) {
  var e = new Error(code);
  e.code = code;
  return e;
}

// ---------------------------------------------------------------------------
// Transport modes

// Entur transportMode → the watch's mode key (picks the badge colour)
var MODE_KEYS = {
  rail: "train", metro: "metro", tram: "tram", bus: "bus", coach: "bus",
  water: "ferry", air: "air", funicular: "funicular", cableway: "cableway", lift: "cableway"
};
var MODE_ORDER = ["train", "metro", "tram", "bus", "ferry", "funicular", "cableway", "air"];
exports.MODE_ORDER = MODE_ORDER;

// The mode groups the settings page can switch off, and the Entur modes in each
var MODE_GROUPS = {
  train: ["rail"], metro: ["metro"], tram: ["tram"], bus: ["bus", "coach"], ferry: ["water"],
  other: ["air", "funicular", "cableway", "lift"]
};
exports.MODE_GROUPS = Object.keys(MODE_GROUPS);

// ["bus", "rail", "bus"] → ["train", "bus"]
function stopModes(transportModes) {
  var seen = {};
  (transportModes || []).forEach(function (m) { if (MODE_KEYS[m]) seen[MODE_KEYS[m]] = true; });
  return MODE_ORDER.filter(function (k) { return seen[k]; });
}

// Enabled groups → Entur modes for a filter, or null when nothing is switched off
function enturModes(groups) {
  if (!groups) return null;
  var all = Object.keys(MODE_GROUPS);
  if (all.every(function (g) { return groups.indexOf(g) >= 0; })) return null;
  var modes = [];
  groups.forEach(function (g) { modes = modes.concat(MODE_GROUPS[g] || []); });
  return modes;
}

// ---------------------------------------------------------------------------
// HTTP

function request(method, url, body) {
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.setRequestHeader("ET-Client-Name", CLIENT_NAME);
    xhr.setRequestHeader("Accept", "application/json");
    if (body) xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = REQUEST_TIMEOUT;
    xhr.onload = function () {
      if (xhr.status < 200 || xhr.status >= 300)
        return reject(fail("entur"));
      try {
        resolve(JSON.parse(xhr.responseText));
      } catch (e) {
        reject(fail("entur"));
      }
    };
    xhr.onerror = function () { reject(fail("network")); };
    xhr.ontimeout = function () { reject(fail("timeout")); };
    xhr.send(body ? JSON.stringify(body) : null);
  });
}

function graphql(query, variables) {
  return request("POST", JOURNEY_PLANNER, { query: query, variables: variables }).then(function (r) {
    if (r.errors && r.errors.length) {
      console.log("Entur GraphQL error: " + JSON.stringify(r.errors[0]));
      if (/OUTSIDE_BOUNDS/.test(r.errors[0].message || ""))
        throw fail("outside"); // e.g. the emulator's GPS
      throw fail("entur");
    }
    return r.data;
  });
}

// ---------------------------------------------------------------------------
// Stations

// Search for stations by name (settings page). lang: "en", "nb" or "nn"
exports.searchStations = function (text, lang) {
  text = String(text || "").trim();
  if (!text) return Promise.resolve([]);
  // v3 answers 400 to unknown parameters (e.g. v1's text/size)
  var url = GEOCODER + "/autocomplete?layers=stopPlace&limit=20&lang=" + (lang === "en" ? "en" : "no") + "&q=" + encodeURIComponent(text);
  return request("GET", url).then(function (r) {
    return (r.features || []).map(function (f) {
      var p = f.properties;
      var address = p.address || {};
      return {
        id: p.id,
        name: (p.names && p.names["default"]) || "",
        city: address.locality || address.county || "",
        modes: stopModes((p.transportModes || []).map(function (m) { return m.mode; }))
      };
    }).filter(function (s) { return /^NSR:StopPlace:/.test(s.id); });
  });
};

// One station by id (used to fill in favourites saved as bare ids).
exports.getStation = function (id) {
  return graphql(
    "query ($id: String!) { stopPlace(id: $id) { id name transportMode } }",
    { id: id }
  ).then(function (data) {
    var s = data.stopPlace;
    return s && { id: s.id, name: s.name, city: "", modes: stopModes(s.transportMode) };
  });
};

// ---------------------------------------------------------------------------
// Nearby

var PERMISSION_DENIED = 1; // PositionError.PERMISSION_DENIED

// The phone's position (GPS). Rejects with "denied" when the user has not
// allowed location, else "location" (no fix, timeout …).
function position(maximumAge) {
  if (DEBUG_LOCATION_DENIED) return Promise.reject(fail("denied"));
  if (DEBUG_POSITION) return Promise.resolve(DEBUG_POSITION);
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.reject(fail("denied"));
  return new Promise(function (resolve, reject) {
    navigator.geolocation.getCurrentPosition(function (pos) {
      resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude });
    }, function (err) {
      console.log("Geolocation failed: " + (err && (err.message || err.code)));
      reject(fail(err && err.code === PERMISSION_DENIED ? "denied" : "location"));
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: maximumAge || 60000 });
  });
}

// Whether the app may use location: resolves false only when the user has
// refused it (no fix or a timeout still counts as allowed). There is no way
// to ask without trying, so this asks for a position, accepting an old one.
exports.locationAllowed = function () {
  return position(24 * 60 * 60 * 1000).then(function () { return true; }, function (err) {
    return err.code !== "denied";
  });
};

// The closest stations, nearest first.
//   opts: { radius (m), count, modes (enabled groups, see MODE_GROUPS) }
// With modes switched off, only stations served by an enabled mode are listed.
exports.getNearby = function (opts) {
  var modes = enturModes(opts.modes);
  var query =
    "query ($lat: Float!, $lon: Float!, $radius: Float!, $count: Int!" + (modes ? ", $modes: [TransportMode]" : "") + ") {" +
    "  nearest(latitude: $lat, longitude: $lon, maximumDistance: $radius, maximumResults: $count," +
    "          filterByPlaceTypes: [stopPlace], filterByInUse: true" + (modes ? ", filterByModes: $modes" : "") + ") {" +
    "    edges { node { distance place { ... on StopPlace { id name transportMode } } } }" +
    "  }" +
    "}";
  return position().then(function (here) {
    // maximumResults counts quays, not stations, so ask for plenty and trim.
    return graphql(query, { lat: here.lat, lon: here.lon, radius: opts.radius, count: 100, modes: modes });
  }).then(function (data) {
    var seen = {};
    return data.nearest.edges.map(function (e) {
      var s = e.node.place || {};
      return { id: s.id, name: s.name, modes: stopModes(s.transportMode), dist: Math.round(e.node.distance) };
    }).filter(function (s) {
      if (!s.id || seen[s.id]) return false;
      return (seen[s.id] = true);
    }).sort(function (a, b) { return a.dist - b.dist; })
      .slice(0, opts.count);
  });
};

// ---------------------------------------------------------------------------
// Departures

function departuresQuery(filtered) {
  return "query ($id: String!" + (filtered ? ", $modes: [TransportMode]" : "") + ") {" +
    "  stopPlace(id: $id) {" +
    "    estimatedCalls(timeRange: 7200, numberOfDepartures: 100" + (filtered ? ", whiteListedModes: $modes" : "") + ") {" +
    "      expectedDepartureTime realtime" +
    "      quay { publicCode }" +
    "      destinationDisplay { frontText }" +
    "      serviceJourney { line {" +
    "        publicCode name transportMode" +
    "        presentation { colour textColour }" +
    "        operator { name }" +
    "        authority { name }" +
    "      } }" +
    "    }" +
    "  }" +
    "}";
}

// The brand passengers know (Ruter, AtB, Skyss …), not the operator that runs
// the vehicles (Unibuss, Tide Buss …). "Go-Ahead Norge AS" → "Go-Ahead Norge"
function brandName(line) {
  var name = (line.authority && line.authority.name) || (line.operator && line.operator.name) || "";
  return name.replace(/\s+(AS|ASA|AB|A\/S)$/i, "");
}

function hexColour(c) {
  return /^[0-9a-f]{6}$/i.test(c || "") ? c.toUpperCase() : undefined;
}

// Departures over the next two hours, sorted by time (cancelled ones excluded).
//   opts: { modes (enabled groups, see MODE_GROUPS) }
exports.getDepartures = function (id, opts) {
  var modes = enturModes(opts && opts.modes);
  return graphql(departuresQuery(!!modes), { id: id, modes: modes }).then(function (data) {
    if (!data.stopPlace) throw fail("station");
    return data.stopPlace.estimatedCalls.map(function (c) {
      var line = c.serviceJourney.line;
      var mode = MODE_KEYS[line.transportMode] || line.transportMode || "bus";
      var p = line.presentation || {};
      var d = {
        line: line.publicCode || "–",
        dest: (c.destinationDisplay && c.destinationDisplay.frontText) || line.name || "",
        plat: (c.quay && c.quay.publicCode) || "",
        mode: mode,
        t: Math.round(Date.parse(c.expectedDepartureTime) / 1000),
        rt: !!c.realtime,
        brand: brandName(line)
      };
      var col = hexColour(p.colour);
      if (col) {
        d.col = col;
        d.tcol = hexColour(p.textColour) || "FFFFFF";
      }
      return d;
    }).sort(function (a, b) { return a.t - b.t; });
  });
};
