/**
 * Key faces rendered as SVG data URLs. Stream Deck scales them to the device's key size,
 * so everything is drawn on a 144×144 canvas.
 */

const SIZE = 144;

export const palette = {
	bg: "#111318",
	panel: "#1c1f26",
	text: "#f4f5f7",
	muted: "#9aa0ab",
	running: "#2f7cf6",
	waiting: "#f5a623",
	error: "#e5484d",
	idle: "#3a3f4b",
	ok: "#30a46c",
	deny: "#e5484d",
	offline: "#5b606b",
} as const;

export function escapeXml(text: string): string {
	return text.replace(/[<>&"']/g, (c) =>
		c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === '"' ? "&quot;" : "&apos;",
	);
}

/**
 * Greedy word wrap by an approximate character budget (SVG has no text layout).
 * Overlong words are hard-split, and the last line gets an ellipsis when truncated.
 */
export function wrap(text: string, maxChars: number, maxLines: number): string[] {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let current = "";
	const push = (line: string) => {
		lines.push(line);
	};
	for (let word of words) {
		while (word.length > maxChars) {
			if (current) {
				push(current);
				current = "";
			}
			push(word.slice(0, maxChars));
			word = word.slice(maxChars);
		}
		const candidate = current ? `${current} ${word}` : word;
		if (candidate.length <= maxChars) {
			current = candidate;
		} else {
			push(current);
			current = word;
		}
	}
	if (current) push(current);
	if (lines.length > maxLines) {
		const kept = lines.slice(0, maxLines);
		const last = kept[maxLines - 1] ?? "";
		kept[maxLines - 1] = `${last.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
		return kept;
	}
	return lines;
}

function textLines(
	lines: readonly string[],
	opts: { y: number; size: number; lineHeight?: number; color?: string; weight?: number; anchor?: "middle" | "start" },
): string {
	const lh = opts.lineHeight ?? Math.round(opts.size * 1.2);
	const anchor = opts.anchor ?? "middle";
	const x = anchor === "middle" ? SIZE / 2 : 12;
	return lines
		.map(
			(line, i) =>
				`<text x="${x}" y="${opts.y + i * lh}" font-family="-apple-system, 'SF Pro Text', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="${opts.size}" font-weight="${opts.weight ?? 600}" fill="${opts.color ?? palette.text}" text-anchor="${anchor}">${escapeXml(line)}</text>`,
		)
		.join("");
}

function svg(body: string, bg: string = palette.bg): string {
	const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="${bg}"/>${body}</svg>`;
	return `data:image/svg+xml;charset=utf8,${encodeURIComponent(markup)}`;
}

/** Count bubble in the bottom-right corner (clear of titles and headers). */
function badge(count: number, color: string): string {
	if (count <= 1) return "";
	const label = count > 99 ? "99+" : String(count);
	return `<circle cx="124" cy="124" r="13" fill="${color}"/>${textLines([label], { y: 129, size: 14, weight: 800, color: palette.bg }).replace(`x="${SIZE / 2}"`, `x="124"`)}`;
}

function statusBar(color: string): string {
	return `<rect x="0" y="0" width="${SIZE}" height="10" fill="${color}"/>`;
}

// ---------------------------------------------------------------------------------------------
// Icons (simple geometric glyphs so no font/emoji support is needed)
// ---------------------------------------------------------------------------------------------

const glyph = {
	check: (cx: number, cy: number, s: number, c: string) =>
		`<path d="M${cx - s} ${cy} L${cx - s * 0.3} ${cy + s * 0.7} L${cx + s} ${cy - s * 0.7}" fill="none" stroke="${c}" stroke-width="${s * 0.35}" stroke-linecap="round" stroke-linejoin="round"/>`,
	cross: (cx: number, cy: number, s: number, c: string) =>
		`<path d="M${cx - s * 0.75} ${cy - s * 0.75} L${cx + s * 0.75} ${cy + s * 0.75} M${cx + s * 0.75} ${cy - s * 0.75} L${cx - s * 0.75} ${cy + s * 0.75}" stroke="${c}" stroke-width="${s * 0.35}" stroke-linecap="round"/>`,
	stop: (cx: number, cy: number, s: number, c: string) =>
		`<rect x="${cx - s}" y="${cy - s}" width="${s * 2}" height="${s * 2}" rx="${s * 0.3}" fill="${c}"/>`,
	dot: (cx: number, cy: number, r: number, c: string) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/>`,
	send: (cx: number, cy: number, s: number, c: string) =>
		`<path d="M${cx - s} ${cy - s * 0.85} L${cx + s} ${cy} L${cx - s} ${cy + s * 0.85} L${cx - s * 0.55} ${cy} Z" fill="${c}"/>`,
	plus: (cx: number, cy: number, s: number, c: string) =>
		`<path d="M${cx} ${cy - s} V${cy + s} M${cx - s} ${cy} H${cx + s}" stroke="${c}" stroke-width="${s * 0.35}" stroke-linecap="round"/>`,
	/** Push pin: round head, collar and needle, tilted 45°. */
	pin: (cx: number, cy: number, s: number, c: string) =>
		`<g transform="translate(${cx} ${cy}) rotate(45) scale(${s / 10})"><rect x="-4" y="-10" width="8" height="8" rx="2" fill="${c}"/><rect x="-7" y="-3" width="14" height="3" rx="1.5" fill="${c}"/><path d="M0 0 V10" stroke="${c}" stroke-width="2" stroke-linecap="round"/></g>`,
	/** Settle: a tray with a downward arrow. */
	settle: (cx: number, cy: number, s: number, c: string) =>
		`<g transform="translate(${cx} ${cy}) scale(${s / 10})" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M-10 2 V9 H10 V2"/><path d="M0 -10 V3 M-5 -2 L0 3 L5 -2"/></g>`,
	/** Un-settle: a tray with an upward arrow. */
	unsettle: (cx: number, cy: number, s: number, c: string) =>
		`<g transform="translate(${cx} ${cy}) scale(${s / 10})" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M-10 2 V9 H10 V2"/><path d="M0 4 V-9 M-5 -4 L0 -9 L5 -4"/></g>`,
};

// ---------------------------------------------------------------------------------------------
// Key faces
// ---------------------------------------------------------------------------------------------

export const statusColor = {
	running: palette.running,
	waiting: palette.waiting,
	error: palette.error,
	idle: palette.idle,
} as const;

export const statusLabel = {
	running: "Running",
	waiting: "Waiting",
	error: "Error",
	idle: "Idle",
} as const;

export interface ThreadFace {
	title: string;
	project?: string | undefined;
	status: keyof typeof statusColor;
	pendingCount?: number;
	pinned?: boolean;
	settled?: boolean;
	/** Dim the key when the connection is down. */
	stale?: boolean;
}

export function threadKey(face: ThreadFace): string {
	const color = face.stale ? palette.offline : statusColor[face.status];
	const project = face.project ? textLines(wrap(face.project, 16, 1), { y: 32, size: 15, color: palette.muted, weight: 600 }) : "";
	const title = textLines(wrap(face.title, 13, 3), { y: face.project ? 60 : 50, size: 18, lineHeight: 21 });
	const label = face.stale ? "Offline" : face.settled && face.status === "idle" ? "Settled" : statusLabel[face.status];
	const footer = `${glyph.dot(30, 124, 7, color)}${textLines([label], { y: 130, size: 16, color, weight: 700 }).replace(`x="${SIZE / 2}"`, `x="44"`).replace(`text-anchor="middle"`, `text-anchor="start"`)}`;
	const pin = face.pinned ? glyph.pin(128, 26, 8, palette.muted) : "";
	return svg(`${statusBar(color)}${project}${pin}${title}${footer}${badge(face.pendingCount ?? 0, palette.waiting)}`);
}

export type ThreadOp = "settle" | "unsettle" | "pin" | "unpin";

const opLabel: Record<ThreadOp, string> = { settle: "Settle", unsettle: "Un-settle", pin: "Pin", unpin: "Unpin" };

/** Settle / Pin keys: the operation a press performs, and the thread it applies to. */
export function threadOpKey(face: { op: ThreadOp; thread?: string | undefined; stale?: boolean; flash?: "ok" | "error" | undefined }): string {
	const enabled = !face.stale && !!face.thread;
	const accent = !enabled ? palette.offline : face.op === "pin" || face.op === "unpin" ? palette.running : palette.ok;
	const icon =
		face.op === "pin"
			? glyph.pin(72, 50, 22, accent)
			: face.op === "unpin"
				? `${glyph.pin(72, 50, 22, accent)}<path d="M50 28 L94 72" stroke="${palette.bg}" stroke-width="9" stroke-linecap="round"/><path d="M50 28 L94 72" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>`
				: face.op === "settle"
					? glyph.settle(72, 50, 22, accent)
					: glyph.unsettle(72, 50, 22, accent);
	const bg = face.flash === "ok" ? palette.ok : face.flash === "error" ? palette.error : palette.bg;
	const sub = face.stale ? "offline" : (face.thread ?? "no thread");
	return svg(
		`${icon}${textLines([opLabel[face.op]], { y: 102, size: 19, color: enabled ? palette.text : palette.muted })}${textLines(wrap(sub, 17, 2), { y: 121, size: 12, lineHeight: 14, color: palette.muted, weight: 500 })}`,
		bg,
	);
}

export function emptyThreadKey(message: string): string {
	return svg(`${statusBar(palette.idle)}${textLines(wrap(message, 13, 4), { y: 62, size: 17, color: palette.muted })}`);
}

export interface ApprovalFace {
	decision: "approve" | "approveSession" | "deny";
	/** Summary of the oldest pending approval, or undefined when there is none. */
	summary?: string | undefined;
	thread?: string | undefined;
	count: number;
	stale?: boolean;
}

export function approvalKey(face: ApprovalFace): string {
	const isDeny = face.decision === "deny";
	const accent = isDeny ? palette.deny : palette.ok;
	const verb = face.decision === "approve" ? "Approve" : face.decision === "approveSession" ? "Session" : "Deny";
	if (face.stale || face.count === 0 || !face.summary) {
		const icon = isDeny ? glyph.cross(72, 58, 22, palette.offline) : glyph.check(72, 58, 22, palette.offline);
		return svg(`${icon}${textLines([verb], { y: 112, size: 18, color: palette.muted })}${textLines([face.stale ? "offline" : "nothing pending"], { y: 132, size: 13, color: palette.offline, weight: 500 })}`);
	}
	const icon = isDeny ? glyph.cross(26, 30, 12, palette.text) : glyph.check(26, 30, 12, palette.text);
	const head = `<rect width="${SIZE}" height="54" fill="${accent}"/>${icon}${textLines([verb], { y: 37, size: 18, weight: 800, anchor: "start" }).replace(`x="12"`, `x="46"`)}`;
	const summary = textLines(wrap(face.summary, 14, 3), { y: 78, size: 16, lineHeight: 19, weight: 600 });
	const footer = [face.count > 1 ? `1 of ${face.count}` : undefined, face.thread].filter(Boolean).join(" · ");
	const thread = footer ? textLines(wrap(footer, 20, 1), { y: 136, size: 12, color: face.count > 1 ? palette.waiting : palette.muted, weight: 600 }) : "";
	return svg(`${head}${summary}${thread}`, palette.panel);
}

export interface ConnectionFace {
	state: "connected" | "connecting" | "offline" | "unauthorized" | "unconfigured" | "incompatible";
	running: number;
	waiting: number;
	label?: string | undefined;
}

export function connectionKey(face: ConnectionFace): string {
	const color =
		face.state === "connected"
			? face.waiting > 0
				? palette.waiting
				: face.running > 0
					? palette.running
					: palette.ok
			: face.state === "connecting"
				? palette.muted
				: palette.error;
	const logo = `<text x="72" y="62" font-family="-apple-system, 'SF Pro Display', Helvetica, Arial, sans-serif" font-size="40" font-weight="900" fill="${palette.text}" text-anchor="middle">T3</text>`;
	let lines: string[];
	switch (face.state) {
		case "connected":
			lines = [`${face.running} running`, `${face.waiting} waiting`];
			break;
		case "connecting":
			lines = ["Connecting…"];
			break;
		case "unauthorized":
			lines = ["Not paired", "open settings"];
			break;
		case "unconfigured":
			lines = ["Set up in", "settings"];
			break;
		case "incompatible":
			lines = ["Update", "plugin"];
			break;
		default:
			lines = ["T3 offline"];
	}
	return svg(`${statusBar(color)}${glyph.dot(118, 30, 8, color)}${logo}${textLines(lines, { y: 96, size: 17, color: face.state === "connected" ? palette.text : palette.muted })}`);
}

export function promptKey(label: string, opts: { target?: string | undefined; flash?: "ok" | "error" | undefined; stale?: boolean } = {}): string {
	const bg = opts.flash === "ok" ? palette.ok : opts.flash === "error" ? palette.error : palette.panel;
	const icon = glyph.send(28, 30, 13, opts.stale ? palette.offline : palette.running);
	const text = textLines(wrap(label || "Prompt", 13, 3), { y: 72, size: 18, lineHeight: 21 });
	const target = opts.target ? textLines(wrap(opts.target, 18, 1), { y: 136, size: 12, color: palette.muted, weight: 500 }) : "";
	return svg(`${icon}${text}${target}`, bg);
}

export function interruptKey(opts: { scope: "focused" | "all"; running: number; stale?: boolean }): string {
	const active = opts.running > 0 && !opts.stale;
	const color = active ? palette.error : palette.offline;
	const label = opts.scope === "all" ? "Stop all" : "Stop";
	const sub = opts.stale ? "offline" : active ? `${opts.running} running` : "idle";
	return svg(`${glyph.stop(72, 56, 26, color)}${textLines([label], { y: 112, size: 19, color: active ? palette.text : palette.muted })}${textLines([sub], { y: 132, size: 13, color: palette.muted, weight: 500 })}`);
}

export function newThreadKey(project: string | undefined, stale = false): string {
	return svg(`${glyph.plus(72, 52, 24, stale ? palette.offline : palette.ok)}${textLines(["New thread"], { y: 108, size: 17 })}${project ? textLines(wrap(project, 16, 1), { y: 130, size: 13, color: palette.muted, weight: 500 }) : ""}`);
}
