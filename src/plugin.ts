import streamDeck from "@elgato/streamdeck";

import { ApprovalDialAction } from "./actions/dial";
import { ApproveAction, ConnectionAction, DenyAction, InterruptAction, PinAction, PromptAction, SettleAction, ThreadAction } from "./actions/keys";
import { T3Connection } from "./t3/client";
import { DEFAULT_SERVER_URL, issueLocalToken } from "./t3/pairing";
import { pickerThreads } from "./t3/selectors";

type GlobalSettings = {
	serverUrl?: string;
	token?: string;
	/** "cli" when the token came from "Pair with local T3 Code", so it can be renewed automatically. */
	pairedVia?: "cli" | "manual";
};

streamDeck.logger.setLevel("info");
const log = streamDeck.logger.createScope("t3");

let globals: GlobalSettings = {};

async function saveGlobals(next: GlobalSettings): Promise<void> {
	globals = next;
	await streamDeck.settings.setGlobalSettings(next);
	applyGlobals();
}

async function pairLocally(): Promise<string> {
	const token = await issueLocalToken();
	await saveGlobals({ ...globals, serverUrl: globals.serverUrl || DEFAULT_SERVER_URL, token, pairedVia: "cli" });
	log.info("Paired with local T3 Code");
	return token;
}

const t3 = new T3Connection({
	logger: log,
	onUnauthorized: async () => {
		// Renew automatically only for tokens this plugin created on this computer.
		if (globals.pairedVia !== "cli") return undefined;
		log.info("Token rejected; re-pairing with local T3 Code");
		return pairLocally();
	},
});

function applyGlobals(): void {
	t3.configure({ serverUrl: globals.serverUrl || DEFAULT_SERVER_URL, token: globals.token });
}

// -------------------------------------------------------------------------------------------------
// Property inspector messages (shared by every action, see ui/common.js)
// -------------------------------------------------------------------------------------------------

function statusText(): { ok: boolean; text: string } {
	const c = t3.snapshot.connection;
	switch (c.kind) {
		case "connected":
			return { ok: true, text: `connected${c.environmentLabel ? ` to ${c.environmentLabel}` : ""}` };
		case "connecting":
			return { ok: false, text: "connecting…" };
		case "unconfigured":
			return { ok: false, text: "not paired" };
		case "unauthorized":
			return { ok: false, text: `token rejected (${c.message})` };
		case "incompatible":
			return { ok: false, text: c.message };
		default:
			return { ok: false, text: `offline: ${c.message}` };
	}
}

async function sendStatus(): Promise<void> {
	await streamDeck.ui.sendToPropertyInspector({ event: "t3.status", ...statusText() });
}

streamDeck.ui.onSendToPlugin<{ event?: string }>(async (ev) => {
	const event = ev.payload?.event;
	try {
		if (event === "t3.status") {
			await sendStatus();
		} else if (event === "t3.pair") {
			try {
				await pairLocally();
				await streamDeck.ui.sendToPropertyInspector({ event: "t3.status", ok: true, text: "paired, connecting…" });
			} catch (error) {
				log.error(`Pairing failed: ${String(error)}`);
				await streamDeck.ui.sendToPropertyInspector({ event: "t3.status", ok: false, text: error instanceof Error ? error.message : String(error) });
			}
		} else if (event === "t3.threads") {
			const items = pickerThreads(t3.snapshot)
				.slice(0, 150)
				.map((t) => ({
					label: `${t.pinned ? "📌 " : ""}${t.projectName ? `${t.projectName} · ` : ""}${t.title}${t.settled ? " (settled)" : ""}`,
					value: t.id,
				}));
			await streamDeck.ui.sendToPropertyInspector({ event: "t3.threads", items });
		}
	} catch (error) {
		log.error(`Property inspector request ${String(event)} failed: ${String(error)}`);
	}
});

// Keep an open property inspector's status line current.
let lastStatus = "";
t3.onChange(() => {
	const next = JSON.stringify(statusText());
	if (next === lastStatus) return;
	lastStatus = next;
	if (streamDeck.ui.action) void sendStatus().catch(() => undefined);
});

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
	globals = ev.settings;
	applyGlobals();
});

// -------------------------------------------------------------------------------------------------
// Actions
// -------------------------------------------------------------------------------------------------

streamDeck.actions.registerAction(new ConnectionAction(t3));
streamDeck.actions.registerAction(new ThreadAction(t3));
streamDeck.actions.registerAction(new ApproveAction(t3));
streamDeck.actions.registerAction(new DenyAction(t3));
streamDeck.actions.registerAction(new PromptAction(t3));
streamDeck.actions.registerAction(new InterruptAction(t3));
streamDeck.actions.registerAction(new SettleAction(t3));
streamDeck.actions.registerAction(new PinAction(t3));
streamDeck.actions.registerAction(new ApprovalDialAction(t3));

await streamDeck.connect();
globals = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
applyGlobals();
