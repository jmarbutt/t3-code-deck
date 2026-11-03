// Renders the static PNG icons the Stream Deck manifest needs (action list icons,
// category icon, marketplace icon, default key images). Live key faces are SVG and
// rendered at runtime, see src/render/svg.ts.
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../com.jmarbutt.t3codedeck.sdPlugin/imgs");

/** Monochrome glyphs (white on transparent) for the action list, drawn in a 20×20 box. */
const glyphs = {
	connection: `<circle cx="10" cy="10" r="7" fill="none" stroke="#fff" stroke-width="2"/><circle cx="10" cy="10" r="3" fill="#fff"/>`,
	thread: `<rect x="3" y="4" width="14" height="2.4" rx="1.2" fill="#fff"/><rect x="3" y="8.8" width="10" height="2.4" rx="1.2" fill="#fff"/><circle cx="15" cy="15" r="3" fill="#fff"/><rect x="3" y="13.6" width="7" height="2.4" rx="1.2" fill="#fff"/>`,
	approve: `<path d="M4 10.5 L8.3 14.5 L16 5.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
	deny: `<path d="M5 5 L15 15 M15 5 L5 15" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`,
	prompt: `<path d="M3 3.5 L17 10 L3 16.5 L5.5 10 Z" fill="#fff"/>`,
	interrupt: `<rect x="4" y="4" width="12" height="12" rx="2.5" fill="#fff"/>`,
	newThread: `<path d="M10 3 V17 M3 10 H17" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`,
	settle: `<path d="M3 11 V16 H17 V11" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 3 V12 M6.5 8.5 L10 12 L13.5 8.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
	pin: `<g transform="translate(10 10) rotate(45)"><rect x="-3.2" y="-8" width="6.4" height="6.4" rx="1.6" fill="#fff"/><rect x="-5.6" y="-2.4" width="11.2" height="2.4" rx="1.2" fill="#fff"/><path d="M0 0 V8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></g>`,
	approvalDial: `<circle cx="10" cy="10" r="7.5" fill="none" stroke="#fff" stroke-width="2"/><path d="M6.5 10.3 L9 12.8 L13.8 7.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
};

/** Coloured default key images (shown before the plugin draws its live face). */
const keyColors = {
	connection: "#30a46c",
	thread: "#2f7cf6",
	approve: "#30a46c",
	deny: "#e5484d",
	prompt: "#2f7cf6",
	interrupt: "#e5484d",
	newThread: "#30a46c",
	approvalDial: "#f5a623",
	settle: "#30a46c",
	pin: "#2f7cf6",
};

function png(svg, width) {
	return new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true } }).render().asPng();
}

function write(rel, svg, width) {
	const file = path.join(root, rel);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, png(svg, width));
}

const wrap20 = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">${inner}</svg>`;
const keySvg = (inner, color) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><rect width="72" height="72" fill="#111318"/><g transform="translate(16 16) scale(2)">${inner.replaceAll("#fff", color)}</g></svg>`;

for (const [name, inner] of Object.entries(glyphs)) {
	write(`actions/${name}/icon.png`, wrap20(inner), 20);
	write(`actions/${name}/icon@2x.png`, wrap20(inner), 40);
	write(`actions/${name}/key.png`, keySvg(inner, keyColors[name]), 72);
	write(`actions/${name}/key@2x.png`, keySvg(inner, keyColors[name]), 144);
}

// Category icon: monochrome, 28×28 (@2x 56).
const category = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><text x="14" y="20" font-family="Helvetica, Arial, sans-serif" font-size="15" font-weight="900" fill="#fff" text-anchor="middle">T3</text></svg>`;
write("plugin/category-icon.png", category, 28);
write("plugin/category-icon@2x.png", category, 56);

// Marketplace / plugin icon: 256×256 (@2x 512).
const marketplace = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="48" fill="#111318"/><rect x="0" y="0" width="256" height="18" fill="#2f7cf6"/><text x="128" y="150" font-family="Helvetica, Arial, sans-serif" font-size="96" font-weight="900" fill="#f4f5f7" text-anchor="middle">T3</text><circle cx="88" cy="200" r="12" fill="#30a46c"/><circle cx="128" cy="200" r="12" fill="#f5a623"/><circle cx="168" cy="200" r="12" fill="#2f7cf6"/></svg>`;
write("plugin/marketplace.png", marketplace, 256);
write("plugin/marketplace@2x.png", marketplace, 512);

console.log(`Icons written to ${root}`);
