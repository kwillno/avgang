// Avgang — watch side (Alloy / Moddable XS).
//
// Screens form a stack:
//   home        "Nearby stations" + the favourite stations picked in Settings
//   nearby      stations close to the user (from the phone)
//   departures  the next departures from one station (from the phone)
//
// Data comes from src/pkjs/index.js over AppMessage; see the protocol notes
// at the top of that file.

import Poco from "commodetto/Poco";
import Button from "pebble/button";
import Message from "pebble/message";

const PHONE_TIMEOUT = 15000;	// ms before a request is reported as failed
const FAVORITES_KEY = "favorites";
const LANG_KEY = "lang";
const LOCATION_KEY = "location";

// ---------------------------------------------------------------------------
// Texts. The language is picked in Settings; the phone sends it as "config"
// and it is cached so the right language shows before the phone answers.

const TEXTS = {
	en: {
		nearby: "Nearby stations", nearbySub: "Stations close to you",
		loadingFavorites: "Loading favourites…", findingStations: "Finding stations…",
		loadingDepartures: "Loading departures…", updating: "Updating…",
		noStations: "No stations nearby", noDepartures: "No upcoming departures",
		addFavorites: "Add favourites in Settings", updated: "Updated",
		noStationsHome: "Choose stations in Settings, or allow location to see stations near you",
		phoneTimeout: "Phone not responding", badData: "Bad data from phone",
		now: "now", min: "min", platform: "Pl.", stop: "Stop", scheduled: "sched.",
		decimal: ".",
	},
	nb: {
		nearby: "I nærheten", nearbySub: "Stasjoner nær deg",
		loadingFavorites: "Laster favoritter…", findingStations: "Finner stasjoner…",
		loadingDepartures: "Laster avganger…", updating: "Oppdaterer…",
		noStations: "Ingen stasjoner i nærheten", noDepartures: "Ingen avganger",
		addFavorites: "Legg til favoritter i Innstillinger", updated: "Oppdatert",
		noStationsHome: "Velg stasjoner i Innstillinger, eller tillat posisjon for å se stasjoner nær deg",
		phoneTimeout: "Telefonen svarer ikke", badData: "Feil data fra telefonen",
		now: "nå", min: "min", platform: "Spor", stop: "Plf.", scheduled: "rutetid",
		decimal: ",",
	},
	nn: {
		nearby: "I nærleiken", nearbySub: "Stasjonar nær deg",
		loadingFavorites: "Lastar favorittar…", findingStations: "Finn stasjonar…",
		loadingDepartures: "Lastar avgangar…", updating: "Oppdaterer…",
		noStations: "Ingen stasjonar i nærleiken", noDepartures: "Ingen avgangar",
		addFavorites: "Legg til favorittar i Innstillingar", updated: "Oppdatert",
		noStationsHome: "Vel stasjonar i Innstillingar, eller tillat posisjon for å sjå stasjonar nær deg",
		phoneTimeout: "Telefonen svarar ikkje", badData: "Feil data frå telefonen",
		now: "no", min: "min", platform: "Spor", stop: "Plf.", scheduled: "rutetid",
		decimal: ",",
	},
};

let text = TEXTS[localStorage.getItem(LANG_KEY)] ?? TEXTS.en;

function setLanguage(lang) {
	if (!TEXTS[lang])
		return;
	text = TEXTS[lang];
	try {
		localStorage.setItem(LANG_KEY, lang);
	} catch {}
	refreshHome();	// the "Nearby stations" row
}

// Whether the phone may use location (the Location permission is optional).
// Without it there is no "Nearby stations" row. Sent with "config" and cached.
let locationAllowed = localStorage.getItem(LOCATION_KEY) !== "false";

function setLocationAllowed(allowed) {
	if (typeof allowed !== "boolean" || allowed === locationAllowed)
		return;
	locationAllowed = allowed;
	try {
		localStorage.setItem(LOCATION_KEY, String(allowed));
	} catch {}
	refreshHome();
}

function refreshHome() {
	for (const screen of stack)
		if (screen.kind === "home")
			setFavorites(screen, screen.favorites);
}

// ---------------------------------------------------------------------------
// Screens

const stack = [];

function top() {
	return stack[stack.length - 1];
}

function homeScreen() {
	const screen = {
		kind: "home",
		title: null,	// no header: the user knows which app they opened
		items: [],
		selected: 0,
		emptyText: "noStationsHome",	// no favourites and no location
		loadingText: "loadingFavorites",
	};
	setFavorites(screen, loadCachedFavorites());
	return screen;
}

function setFavorites(screen, favorites) {
	const items = locationAllowed ? [{ type: "nearby", name: text.nearby, modes: text.nearbySub }] : [];
	for (const s of favorites)
		items.push({ type: "station", id: s.id, name: s.name, modes: s.modes });
	screen.items = items;
	screen.favorites = favorites;
	screen.favoriteCount = favorites.length;
	screen.selected = Math.max(0, Math.min(screen.selected, items.length - 1));
}

function nearbyScreen() {
	return {
		kind: "nearby",
		title: null,	// no header: they just picked "Nearby stations"
		items: [],
		selected: 0,
		emptyText: "noStations",	// keys into TEXTS, so a language change applies
		loadingText: "findingStations",
	};
}

function departuresScreen(station) {
	return {
		kind: "departures",
		title: station.name,
		stopId: station.id,
		items: [],
		selected: 0,
		emptyText: "noDepartures",
		loadingText: "loadingDepartures",
	};
}

function push(screen) {
	stack.push(screen);
	if (stack.length === 2)
		enableBack(true);
	draw();
}

function pop() {
	if (stack.length <= 1)
		return;
	const screen = stack.pop();
	clearTimeout(screen.timer);
	if (stack.length === 1)
		enableBack(false);
	draw();
}

function activate(screen) {
	const item = screen.items[screen.selected];
	if (!item)
		return;
	if (screen.kind === "home" && item.type === "nearby") {
		const next = nearbyScreen();
		push(next);
		load(next, "nearby");
	} else if (screen.kind === "home" || screen.kind === "nearby") {
		const next = departuresScreen(item);
		push(next);
		load(next, "departures", item.id);
	} else if (screen.kind === "departures") {
		load(screen, "departures", screen.stopId);	// select = refresh
	}
}

// ---------------------------------------------------------------------------
// Favourites cache, so the home screen shows something before the phone answers

function loadCachedFavorites() {
	try {
		const list = JSON.parse(localStorage.getItem(FAVORITES_KEY));
		if (Array.isArray(list))
			return list;
	} catch {}
	return [];
}

function cacheFavorites(list) {
	try {
		localStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
	} catch {}
}

// ---------------------------------------------------------------------------
// Talking to the phone

const outbox = [];
let writable = false;

const message = new Message({
	keys: ["COMMAND", "ARG", "DATA", "ERROR"],
	onReadable() {
		const msg = this.read();
		receive(msg.get("COMMAND"), msg.get("ARG"), msg.get("DATA"), msg.get("ERROR"));
	},
	onWritable() {
		writable = true;
		flush();
	},
	onSuspend() {
		writable = false;
	},
});

function send(command, arg) {
	if (outbox.some(m => m.get("COMMAND") === command && m.get("ARG") === arg))
		return;	// already queued
	const msg = new Map([["COMMAND", command]]);
	if (arg !== undefined)
		msg.set("ARG", arg);
	outbox.push(msg);
	flush();
}

function flush() {
	if (!writable || !outbox.length)
		return;
	writable = false;	// onWritable fires again when this send completes
	message.write(outbox.shift());
}

// Ask the phone for data for `screen`. Existing items stay visible meanwhile.
function load(screen, command, arg) {
	screen.loading = true;
	screen.error = null;
	clearTimeout(screen.timer);
	screen.timer = setTimeout(() => {
		if (!screen.loading)
			return;
		screen.loading = false;
		screen.error = text.phoneTimeout;
		draw();
	}, PHONE_TIMEOUT);
	send(command, arg);
	draw();
}

function receive(command, arg, data, error) {
	let parsed;
	if (error === undefined && data !== undefined) {
		try {
			parsed = JSON.parse(data);
		} catch {
			error = text.badData;
		}
	}

	if (command === "config") {
		if (parsed) {
			setScale(parsed.scale);
			setLanguage(parsed.lang);
			setLocationAllowed(parsed.location);
		}
		draw();
		return;
	}

	for (const screen of stack) {
		let match = false;
		if (command === "favorites" && screen.kind === "home") {
			match = true;
			if (parsed) {
				setFavorites(screen, parsed);
				cacheFavorites(parsed);
			}
		} else if (command === "nearby" && screen.kind === "nearby") {
			match = true;
			if (parsed)
				screen.items = parsed;
		} else if (command === "departures" && screen.kind === "departures" && screen.stopId === arg) {
			match = true;
			if (parsed) {
				screen.items = parsed;
				screen.updated = clock(new Date);
			}
		}
		if (!match)
			continue;
		screen.loading = false;
		clearTimeout(screen.timer);
		screen.error = error === undefined ? null : String(error);
		screen.selected = Math.max(0, Math.min(screen.selected, screen.items.length - 1));
	}
	draw();
}

// ---------------------------------------------------------------------------
// Formatting

function pad(n) {
	return n < 10 ? "0" + n : String(n);
}

function clock(date) {
	return pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function distance(m) {
	return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", text.decimal)} km`;
}

function departureTime(d) {
	const mins = Math.round((d.t * 1000 - Date.now()) / 60000);
	if (mins <= 0)
		return text.now;
	if (mins <= 10)
		return `${mins} ${text.min}`;
	return d.c;
}

// ---------------------------------------------------------------------------
// Drawing

const render = new Poco(screen);
const round = render.width === render.height;	// gabbro is round
const inset = round ? Math.round(render.width * 0.11) : 0;

// Text size, picked in Settings ("scale"), sent by the phone with the language
// and cached like it. Everything that depends on it is set by applyScale().
const SCALE_KEY = "scale";
const LAYOUTS = {
	//         fonts (size)                    row   title/sub y  badge h   header/footer h (rect, round)
	small:  { header: 18, title: 14, sub: 14, row: 30, subY: 14, badge: 18, headerH: [24, 44], footerH: [18, 40] },
	normal: { header: 24, title: 18, sub: 14, row: 36, subY: 18, badge: 22, headerH: [30, 48], footerH: [18, 40] },
	large:  { header: 28, title: 24, sub: 18, row: 43, subY: 22, badge: 28, headerH: [34, 52], footerH: [22, 44] },
};

let headerFont, titleFont, subFont, badgeFont;
let HEADER_H, FOOTER_H, ROW_H, SUB_Y, BADGE_H, scale;

function applyScale(name) {
	const l = LAYOUTS[name];
	if (!l || name === scale)
		return;
	scale = name;
	headerFont = new render.Font("Gothic-Bold", l.header);
	titleFont = new render.Font("Gothic-Bold", l.title);
	subFont = new render.Font("Gothic-Regular", l.sub);
	badgeFont = new render.Font("Gothic-Bold", l.title);
	ROW_H = l.row;
	SUB_Y = l.subY;
	BADGE_H = l.badge;
	HEADER_H = l.headerH[round ? 1 : 0];
	FOOTER_H = l.footerH[round ? 1 : 0];
}

function setScale(name) {
	if (!LAYOUTS[name])
		return;
	applyScale(name);
	try {
		localStorage.setItem(SCALE_KEY, name);
	} catch {}
}

applyScale(LAYOUTS[localStorage.getItem(SCALE_KEY)] ? localStorage.getItem(SCALE_KEY) : "normal");

const white = render.makeColor(255, 255, 255);
const black = render.makeColor(0, 0, 0);
const gray = render.makeColor(85, 85, 85);
const lightGray = render.makeColor(170, 170, 170);
const selection = render.makeColor(0, 0, 85);

const MODE_COLORS = {
	bus: render.makeColor(170, 0, 0),
	tram: render.makeColor(0, 85, 170),
	metro: render.makeColor(255, 85, 0),
	train: render.makeColor(0, 85, 0),
	ferry: render.makeColor(0, 170, 170),
};

// "RRGGBB" from Entur → the nearest of the watch's 64 colours (2 bits per channel)
const hexColors = new Map;
function hexColor(hex) {
	let color = hexColors.get(hex);
	if (color === undefined) {
		const n = parseInt(hex, 16);
		const level = v => Math.round(v / 85) * 85;
		color = render.makeColor(level(n >> 16), level((n >> 8) & 255), level(n & 255));
		hexColors.set(hex, color);
	}
	return color;
}

// Where a departure leaves from, by mode
function stopLabel(d) {
	if (!d.plat)
		return "";
	return (d.mode === "train" || d.mode === "metro") ? `${text.platform} ${d.plat}` : `${text.stop} ${d.plat}`;
}

const EDGE_H = 24;	// top/bottom margin on round screens without header/footer
const PAD = 6;

function footerText(screen) {
	if (screen.error && screen.items.length)
		return screen.error;
	if (screen.loading && screen.items.length)
		return screen.kind === "home" ? text[screen.loadingText] : text.updating;
	if (screen.kind === "home" && !screen.loading && !screen.favoriteCount && screen.items.length)
		return text.addFavorites;	// only "Nearby stations" is listed
	if (screen.kind === "departures" && screen.updated)
		return `${text.updated} ${screen.updated}`;
	return "";
}

// Shorten text with "…" so it fits in width (e.g. "Trondheim hurtigbåtterminal").
function fit(text, font, width) {
	if (render.getTextWidth(text, font) <= width)
		return text;
	let n = text.length;
	while (n > 1 && render.getTextWidth(text.slice(0, n).trimEnd() + "…", font) > width)
		n--;
	return text.slice(0, n).trimEnd() + "…";
}

// Break text into lines that fit in width (a word too long is shortened by fit()).
function wrap(text, font, width) {
	const lines = [];
	let line = "";
	for (const word of text.split(" ")) {
		const next = line ? line + " " + word : word;
		if (line && render.getTextWidth(next, font) > width) {
			lines.push(line);
			line = word;
		} else
			line = next;
	}
	if (line)
		lines.push(line);
	return lines;
}

function drawCentered(text, font, color, y, x = 0, width = render.width) {
	text = fit(text, font, width);
	const w = render.getTextWidth(text, font);
	render.drawText(text, font, color, x + ((width - w) >> 1), y, width);
}

function draw() {
	const screen = top();
	const footer = footerText(screen);
	const headerH = screen.title ? HEADER_H : (round ? EDGE_H : 0);
	const listTop = headerH;
	const listH = render.height - headerH - (footer ? FOOTER_H : (round ? EDGE_H : 0));

	render.begin();
	render.fillRectangle(white, 0, 0, render.width, render.height);

	// Header, only where it tells the user something (the station name)
	if (screen.title) {
		const titleX = inset + PAD + (round ? 14 : 0);
		drawCentered(screen.title, headerFont, black, HEADER_H - headerFont.height - 1,
			titleX, render.width - 2 * titleX);
		render.fillRectangle(lightGray, inset, HEADER_H - 1, render.width - 2 * inset, 1);
	}

	if (!screen.items.length) {
		// Loading / error / empty state
		const status = screen.loading ? text[screen.loadingText] : (screen.error || text[screen.emptyText] || "");
		const x = inset + PAD;
		const lines = wrap(status, titleFont, render.width - 2 * x);
		const y = listTop + ((listH - lines.length * titleFont.height) >> 1);
		lines.forEach((line, i) => drawCentered(line, titleFont, gray, y + i * titleFont.height, x, render.width - 2 * x));
	} else {
		const visible = Math.max(1, Math.floor(listH / ROW_H));
		const count = screen.items.length;
		const first = Math.max(0, Math.min(screen.selected - (visible >> 1), count - visible));
		const shown = Math.min(visible, count);
		// Round screens centre the rows (the corners are cut off); rectangular ones start at the top.
		const y0 = listTop + (round ? ((listH - shown * ROW_H) >> 1) : 0);

		for (let i = 0; i < shown; i++) {
			const index = first + i;
			const y = y0 + i * ROW_H;
			const selected = index === screen.selected;
			if (selected)
				render.fillRectangle(selection, 0, y, render.width, ROW_H);
			if (screen.kind === "departures")
				drawDeparture(screen.items[index], y, selected);
			else
				drawStation(screen.items[index], screen.kind, y, selected);
		}
	}

	if (footer) {
		const fy = render.height - FOOTER_H;
		drawCentered(footer, subFont, gray, fy + (round ? 4 : 0),
			inset + PAD, render.width - 2 * (inset + PAD));
	}

	render.end();
}

function drawStation(item, kind, y, selected) {
	const x = inset + PAD;
	const w = render.width - 2 * x;
	const sub = kind === "nearby" ? `${distance(item.dist)} · ${item.modes}` : item.modes;
	render.drawText(fit(item.name, titleFont, w), titleFont, selected ? white : black, x, y + 1, w);
	render.drawText(fit(sub, subFont, w), subFont, selected ? white : gray, x, y + SUB_Y, w);
}

function drawDeparture(d, y, selected) {
	const x = inset + PAD;
	const right = render.width - inset - PAD;

	// Line badge in the line's own colour, else the mode's
	const badgeW = Math.max(BADGE_H + 8, render.getTextWidth(d.line, badgeFont) + 8);
	const badgeH = BADGE_H;
	const by = y + ((ROW_H - badgeH) >> 1);
	const fill = d.col ? hexColor(d.col) : (MODE_COLORS[d.mode] || gray);
	const ink = d.col && d.tcol ? hexColor(d.tcol) : white;
	render.fillRectangle(fill, x, by, badgeW, badgeH);
	drawCentered(d.line, badgeFont, ink, by + ((badgeH - badgeFont.height) >> 1) - 1, x, badgeW);

	// Time, right-aligned
	const time = departureTime(d);
	const timeW = render.getTextWidth(time, titleFont);
	render.drawText(time, titleFont, selected ? white : black, right - timeW, y + 1);

	// Destination and details
	const tx = x + badgeW + 6;
	const destW = right - timeW - 4 - tx;
	render.drawText(fit(d.dest, titleFont, destW), titleFont, selected ? white : black, tx, y + 1, destW);
	// Brand first (Ruter, AtB …); the clock time only when the right column shows minutes
	const parts = [d.brand, stopLabel(d)];
	if (time !== d.c)
		parts.push(d.c);
	if (!d.rt)
		parts.push(text.scheduled);
	const detail = parts.filter(Boolean).join(" · ");
	render.drawText(fit(detail, subFont, right - tx), subFont, selected ? white : gray, tx, y + SUB_Y, right - tx);
}

// ---------------------------------------------------------------------------
// Buttons

new Button({
	types: ["up", "down", "select"],
	single: { repeat: 200 },
	onPush(down, type, recognizer, count, repeat) {
		if (!down)
			return;
		const screen = top();
		const count_ = screen.items.length;
		if (type === "select") {
			if (!repeat)
				activate(screen);
			return;
		}
		if (!count_)
			return;
		if (type === "up")
			screen.selected = (screen.selected + count_ - 1) % count_;
		else
			screen.selected = (screen.selected + 1) % count_;
		draw();
	},
});

// Back is only captured below the home screen, so back on home exits the app.
let backButton = null;

function enableBack(on) {
	if (on && !backButton) {
		backButton = new Button({
			type: "back",
			onPush(down) {
				if (down)
					pop();
			},
		});
	} else if (!on && backButton) {
		const b = backButton;
		backButton = null;
		setTimeout(() => b.close(), 0);	// don't close from inside its own callback
	}
}

// ---------------------------------------------------------------------------
// Periodic refresh: relative times tick every minute; departures reload.

watch.addEventListener("minutechange", () => {
	const screen = top();
	if (!screen)
		return;
	if (screen.kind === "departures") {
		const now = Date.now() / 1000;
		screen.items = screen.items.filter(d => d.t >= now - 30);
		if (!screen.loading)
			load(screen, "departures", screen.stopId);
	}
	draw();
});

// ---------------------------------------------------------------------------
// Start

const home = homeScreen();
push(home);
send("config");
load(home, "favorites");
