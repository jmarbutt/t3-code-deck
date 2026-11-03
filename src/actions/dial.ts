import streamDeck, { action, type Action, type DialDownEvent, type DialRotateEvent, type TouchTapEvent } from "@elgato/streamdeck";

import type { Snapshot } from "../t3/model";
import { pendingApprovals, threadLabel } from "../t3/selectors";
import { LiveAction } from "./base";

type DialSettings = Record<string, never>;

interface DialFace {
	header: string;
	summary: string;
	thread: string;
	accent: string;
}

/**
 * Stream Deck+ dial: rotate to browse pending permission requests, press to approve the
 * selected one, tap the touch strip to deny it.
 */
@action({ UUID: "com.jmarbutt.t3codedeck.approvaldial" })
export class ApprovalDialAction extends LiveAction<DialSettings> {
	/** Selected request per dial, by requestId so the selection survives list changes. */
	readonly #selected = new Map<string, string>();

	#list(snapshot: Snapshot) {
		return pendingApprovals(snapshot);
	}

	#current(actionId: string, snapshot: Snapshot) {
		const list = this.#list(snapshot);
		const selectedId = this.#selected.get(actionId);
		const index = Math.max(0, list.findIndex((p) => p.requestId === selectedId));
		return { list, index, request: list[index] };
	}

	protected face(action: Action<DialSettings>, _settings: DialSettings, snapshot: Snapshot): string {
		const { list, index, request } = this.#current(action.id, snapshot);
		const face: DialFace =
			snapshot.connection.kind !== "connected"
				? { header: "T3 Code", summary: "Offline", thread: "", accent: "#5b606b" }
				: request
					? {
							header: `Approval ${index + 1} of ${list.length}`,
							summary: request.summary,
							thread: threadLabel(snapshot.threads.get(request.threadId)) ?? "",
							accent: "#f5a623",
						}
					: { header: "Approvals", summary: "Nothing pending", thread: "", accent: "#30a46c" };
		return JSON.stringify(face);
	}

	protected override async paint(action: Action<DialSettings>, face: string): Promise<void> {
		if (!action.isDial()) return;
		const f = JSON.parse(face) as DialFace;
		await action.setFeedback({
			header: f.header,
			summary: f.summary,
			thread: f.thread,
			accent: { value: 100, bar_fill_c: f.accent },
		});
	}

	override async onDialRotate(ev: DialRotateEvent<DialSettings>): Promise<void> {
		const { list, index } = this.#current(ev.action.id, this.t3.snapshot);
		if (list.length === 0) return;
		const next = (((index + ev.payload.ticks) % list.length) + list.length) % list.length;
		const request = list[next];
		if (request) this.#selected.set(ev.action.id, request.requestId);
		await this.render(ev.action);
	}

	override async onDialDown(ev: DialDownEvent<DialSettings>): Promise<void> {
		await this.#decide(ev.action, "accept");
	}

	override async onTouchTap(ev: TouchTapEvent<DialSettings>): Promise<void> {
		await this.#decide(ev.action, "decline");
	}

	async #decide(action: Action<DialSettings>, decision: "accept" | "decline"): Promise<void> {
		const { request } = this.#current(action.id, this.t3.snapshot);
		if (!request) {
			if (action.isDial()) await action.showAlert();
			return;
		}
		try {
			await this.t3.respond(request, decision);
		} catch (error) {
			streamDeck.logger.error(`Dial ${decision} failed: ${String(error)}`);
			if (action.isDial()) await action.showAlert();
		}
	}
}
