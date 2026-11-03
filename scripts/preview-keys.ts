// Renders sample key faces into one PNG for a quick visual check: npx tsx scripts/preview-keys.ts out.png
import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

import { approvalKey, connectionKey, emptyThreadKey, interruptKey, promptKey, threadKey, threadOpKey } from "../src/render/svg";

const faces = [
	connectionKey({ state: "connected", running: 4, waiting: 1 }),
	threadKey({ title: "Event crew guest search: table, party", project: "CoolFocus", status: "running" }),
	threadKey({ title: "WC-15962 consent staff signature", project: "CoolFocus", status: "waiting", pendingCount: 2 }),
	threadKey({ title: "iOS production readiness", project: "Events-Mobile", status: "idle" }),
	approvalKey({ decision: "approve", summary: "npm test -- --watch=false", thread: "CoolFocus · WC-15962", count: 2 }),
	approvalKey({ decision: "deny", summary: "rm -rf dist && pnpm build", thread: "CoolFocus · Build", count: 1 }),
	approvalKey({ decision: "approve", count: 0 }),
	promptKey("Run the tests and fix failures", { target: "CoolFocus · Scheduler Updates" }),
	interruptKey({ scope: "focused", running: 4 }),
	threadKey({ title: "Build failed on CI", project: "OpusKit", status: "error" }),
	emptyThreadKey("No thread"),
	connectionKey({ state: "unauthorized", running: 0, waiting: 0 }),
	threadKey({ title: "Scheduler Updates", project: "CoolFocus", status: "idle", pinned: true }),
	threadKey({ title: "Hope First event readiness", project: "CoolFocus", status: "idle", settled: true }),
	threadOpKey({ op: "settle", thread: "CoolFocus · Scheduler Updates" }),
	threadOpKey({ op: "unsettle", thread: "CoolFocus · Hope First event readiness" }),
	threadOpKey({ op: "pin", thread: "CoolFocus · Event crew guest search" }),
	threadOpKey({ op: "unpin", thread: "CoolFocus · Scheduler Updates" }),
];
const cols = 4;
const cell = 144;
const gap = 16;
const rows = Math.ceil(faces.length / cols);
const W = cols * cell + (cols + 1) * gap;
const H = rows * cell + (rows + 1) * gap;
const images = faces
	.map((url, i) => {
		const x = gap + (i % cols) * (cell + gap);
		const y = gap + Math.floor(i / cols) * (cell + gap);
		const inner = decodeURIComponent(url.replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
		return `<g transform="translate(${x} ${y})"><clipPath id="c${i}"><rect width="144" height="144" rx="18"/></clipPath><g clip-path="url(#c${i})">${inner.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</g></g>`;
	})
	.join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#000"/>${images}</svg>`;
writeFileSync(process.argv[2] ?? "keys-preview.png", new Resvg(svg, { font: { loadSystemFonts: true } }).render().asPng());
