import streamDeck, { action, type Action, type KeyDownEvent, type KeyUpEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { approvalKey, connectionKey, emptyThreadKey, interruptKey, promptKey, threadKey, threadOpKey, type ThreadOp } from "../render/svg";
import type { ApprovalDecision, Snapshot, ThreadInfo } from "../t3/model";
import { activeThread, counts, orderedThreads, pendingApprovals, pendingFor, pinnedThreads, threadLabel } from "../t3/selectors";
import { LiveAction, guarded } from "./base";

// -------------------------------------------------------------------------------------------------
// Status
// -------------------------------------------------------------------------------------------------

type ConnectionSettings = Record<string, never>;

@action({ UUID: "com.jmarbutt.t3codedeck.connection" })
export class ConnectionAction extends LiveAction<ConnectionSettings> {
	protected face(_action: Action<ConnectionSettings>, _settings: ConnectionSettings, snapshot: Snapshot): string {
		const c = counts(snapshot);
		const kind = snapshot.connection.kind;
		return connectionKey({
			state: kind,
			running: c.running,
			waiting: c.waiting,
			label: kind === "connected" ? snapshot.connection.environmentLabel : undefined,
		});
	}

	override async onKeyDown(ev: KeyDownEvent<ConnectionSettings>): Promise<void> {
		await guarded(ev.action, () => streamDeck.system.openUrl(this.t3.appUrl()));
	}
}

// -------------------------------------------------------------------------------------------------
// Thread
// -------------------------------------------------------------------------------------------------

type ThreadSettings = {
	/** slot: Nth most active · pinnedSlot: Nth pinned thread · pinned: a specific thread (legacy name). */
	mode?: "slot" | "pinnedSlot" | "pinned";
	slot?: string;
	threadId?: string;
	/** What holding the key does. */
	holdAction?: "stop" | "settle" | "pin";
};

const slotIndex = (slot: string | undefined) => Math.max(1, Number.parseInt(slot ?? "1", 10) || 1) - 1;

const LONG_PRESS_MS = 800;

@action({ UUID: "com.jmarbutt.t3codedeck.thread" })
export class ThreadAction extends LiveAction<ThreadSettings> {
	readonly #pressedAt = new Map<string, number>();

	#thread(settings: ThreadSettings, snapshot: Snapshot) {
		if (settings.mode === "pinned") return settings.threadId ? snapshot.threads.get(settings.threadId) : undefined;
		if (settings.mode === "pinnedSlot") return pinnedThreads(snapshot)[slotIndex(settings.slot)];
		return orderedThreads(snapshot)[slotIndex(settings.slot)];
	}

	protected face(_action: Action<ThreadSettings>, settings: ThreadSettings, snapshot: Snapshot): string {
		const thread = this.#thread(settings, snapshot);
		if (!thread) {
			if (snapshot.connection.kind !== "connected") return emptyThreadKey("T3 Code offline");
			return emptyThreadKey(
				settings.mode === "pinned" ? (settings.threadId ? "Thread not found" : "Pick a thread") : settings.mode === "pinnedSlot" ? "No pinned thread" : "No thread",
			);
		}
		return threadKey({
			title: thread.title,
			project: thread.projectName,
			status: thread.status,
			pendingCount: pendingFor(snapshot, thread.id).length,
			pinned: thread.pinned,
			settled: thread.settled,
			stale: this.stale,
		});
	}

	override onKeyDown(ev: KeyDownEvent<ThreadSettings>): void {
		this.#pressedAt.set(ev.action.id, Date.now());
	}

	override async onKeyUp(ev: KeyUpEvent<ThreadSettings>): Promise<void> {
		const pressedAt = this.#pressedAt.get(ev.action.id) ?? Date.now();
		this.#pressedAt.delete(ev.action.id);
		const thread = this.#thread(this.settingsOf(ev.action), this.t3.snapshot);
		if (!thread) return void (await ev.action.showAlert());
		if (Date.now() - pressedAt >= LONG_PRESS_MS) {
			const hold = this.settingsOf(ev.action).holdAction ?? "stop";
			await guarded(ev.action, async () => {
				if (hold === "settle") await this.t3.setSettled(thread.id, !thread.settled);
				else if (hold === "pin") await this.t3.setPinned(thread.id, !thread.pinned);
				else {
					if (thread.status !== "running" && thread.status !== "waiting") return false;
					await this.t3.interrupt(thread);
				}
				if (ev.action.isKey()) await ev.action.showOk();
			});
			return;
		}
		await guarded(ev.action, async () => {
			const url = this.t3.threadUrl(thread.id);
			if (!url) return false;
			await streamDeck.system.openUrl(url);
		});
	}

	override onWillDisappear(ev: WillDisappearEvent<ThreadSettings>): void {
		this.#pressedAt.delete(ev.action.id);
		super.onWillDisappear(ev);
	}
}

// -------------------------------------------------------------------------------------------------
// Approve / Deny
// -------------------------------------------------------------------------------------------------

type ApprovalSettings = {
	scope?: "any" | "pinned";
	threadId?: string;
	decision?: "accept" | "acceptForSession";
};

abstract class ApprovalBase extends LiveAction<ApprovalSettings> {
	protected abstract readonly deny: boolean;

	#target(settings: ApprovalSettings, snapshot: Snapshot) {
		const threadId = settings.scope === "pinned" ? settings.threadId : undefined;
		const all = pendingApprovals(snapshot, threadId);
		return { first: all[0], count: all.length };
	}

	protected face(_action: Action<ApprovalSettings>, settings: ApprovalSettings, snapshot: Snapshot): string {
		const { first, count } = this.#target(settings, snapshot);
		return approvalKey({
			decision: this.deny ? "deny" : settings.decision === "acceptForSession" ? "approveSession" : "approve",
			summary: first?.summary,
			thread: first ? threadLabel(snapshot.threads.get(first.threadId)) : undefined,
			count,
			stale: this.stale,
		});
	}

	override async onKeyDown(ev: KeyDownEvent<ApprovalSettings>): Promise<void> {
		const settings = this.settingsOf(ev.action);
		const { first } = this.#target(settings, this.t3.snapshot);
		await guarded(ev.action, async () => {
			if (!first) return false;
			const decision: ApprovalDecision = this.deny ? "decline" : (settings.decision ?? "accept");
			await this.t3.respond(first, decision);
			if (ev.action.isKey()) await ev.action.showOk();
		});
	}
}

@action({ UUID: "com.jmarbutt.t3codedeck.approve" })
export class ApproveAction extends ApprovalBase {
	protected readonly deny = false;
}

@action({ UUID: "com.jmarbutt.t3codedeck.deny" })
export class DenyAction extends ApprovalBase {
	protected readonly deny = true;
}

// -------------------------------------------------------------------------------------------------
// Send prompt
// -------------------------------------------------------------------------------------------------

type PromptSettings = {
	text?: string;
	label?: string;
	target?: "active" | "pinned";
	threadId?: string;
};

@action({ UUID: "com.jmarbutt.t3codedeck.prompt" })
export class PromptAction extends LiveAction<PromptSettings> {
	#thread(settings: PromptSettings, snapshot: Snapshot) {
		return settings.target === "pinned" ? (settings.threadId ? snapshot.threads.get(settings.threadId) : undefined) : activeThread(snapshot);
	}

	protected face(_action: Action<PromptSettings>, settings: PromptSettings, snapshot: Snapshot): string {
		const label = settings.label?.trim() || settings.text?.trim() || "Set a message";
		return promptKey(label, { target: threadLabel(this.#thread(settings, snapshot)), stale: this.stale });
	}

	override async onKeyDown(ev: KeyDownEvent<PromptSettings>): Promise<void> {
		const settings = this.settingsOf(ev.action);
		const text = settings.text?.trim();
		const thread = this.#thread(settings, this.t3.snapshot);
		const label = settings.label?.trim() || text || "";
		try {
			if (!text || !thread) throw new Error(!text ? "No message configured" : "No target thread");
			await this.t3.sendMessage(thread.id, text);
			await this.flash(ev.action, promptKey(label, { target: threadLabel(thread), flash: "ok" }));
		} catch (error) {
			streamDeck.logger.error(`Send prompt failed: ${String(error)}`);
			await this.flash(ev.action, promptKey(label || "Prompt", { target: String(error instanceof Error ? error.message : error), flash: "error" }), 1500);
		}
	}
}

// -------------------------------------------------------------------------------------------------
// Stop
// -------------------------------------------------------------------------------------------------

type InterruptSettings = { scope?: "active" | "all" };

@action({ UUID: "com.jmarbutt.t3codedeck.interrupt" })
export class InterruptAction extends LiveAction<InterruptSettings> {
	protected face(_action: Action<InterruptSettings>, settings: InterruptSettings, snapshot: Snapshot): string {
		const c = counts(snapshot);
		return interruptKey({ scope: settings.scope === "all" ? "all" : "focused", running: c.running + c.waiting, stale: this.stale });
	}

	override async onKeyDown(ev: KeyDownEvent<InterruptSettings>): Promise<void> {
		const settings = this.settingsOf(ev.action);
		const snapshot = this.t3.snapshot;
		const live = [...snapshot.threads.values()].filter((t) => t.status === "running" || t.status === "waiting");
		const targets = settings.scope === "all" ? live : [activeThread(snapshot)].filter((t) => t && live.includes(t));
		await guarded(ev.action, async () => {
			if (targets.length === 0) return false;
			const results = await Promise.allSettled(targets.map((t) => this.t3.interrupt(t!)));
			const failed = results.filter((r) => r.status === "rejected");
			for (const f of failed) streamDeck.logger.error(`Interrupt failed: ${String((f as PromiseRejectedResult).reason)}`);
			if (failed.length > 0) return false;
			if (ev.action.isKey()) await ev.action.showOk();
		});
	}
}

// -------------------------------------------------------------------------------------------------
// Settle / Pin
// -------------------------------------------------------------------------------------------------

type ThreadOpSettings = {
	/** Which thread the key acts on. */
	target?: "active" | "slot" | "pinnedSlot" | "specific";
	slot?: string;
	threadId?: string;
	/** toggle, or always turn the state on / off. */
	behavior?: "toggle" | "on" | "off";
};

/** A key that turns one boolean thread state (settled, pinned) on or off. */
abstract class ThreadOpAction extends LiveAction<ThreadOpSettings> {
	protected abstract readonly onOp: ThreadOp;
	protected abstract readonly offOp: ThreadOp;
	protected abstract isOn(thread: ThreadInfo): boolean;
	protected abstract apply(thread: ThreadInfo, on: boolean): Promise<void>;

	protected thread(settings: ThreadOpSettings, snapshot: Snapshot): ThreadInfo | undefined {
		switch (settings.target) {
			case "specific":
				return settings.threadId ? snapshot.threads.get(settings.threadId) : undefined;
			case "slot":
				return orderedThreads(snapshot)[slotIndex(settings.slot)];
			case "pinnedSlot":
				return pinnedThreads(snapshot)[slotIndex(settings.slot)];
			default:
				return activeThread(snapshot);
		}
	}

	/** The state a press would set, or undefined when the press would do nothing. */
	#next(settings: ThreadOpSettings, thread: ThreadInfo): boolean {
		const behavior = settings.behavior ?? "toggle";
		return behavior === "on" ? true : behavior === "off" ? false : !this.isOn(thread);
	}

	protected face(_action: Action<ThreadOpSettings>, settings: ThreadOpSettings, snapshot: Snapshot): string {
		const thread = this.thread(settings, snapshot);
		const op = thread ? (this.#next(settings, thread) ? this.onOp : this.offOp) : settings.behavior === "off" ? this.offOp : this.onOp;
		return threadOpKey({ op, thread: threadLabel(thread), stale: this.stale });
	}

	override async onKeyDown(ev: KeyDownEvent<ThreadOpSettings>): Promise<void> {
		const settings = this.settingsOf(ev.action);
		const thread = this.thread(settings, this.t3.snapshot);
		await guarded(ev.action, async () => {
			if (!thread) return false;
			const next = this.#next(settings, thread);
			if (next === this.isOn(thread)) return false; // already in that state
			await this.apply(thread, next);
			if (ev.action.isKey()) await ev.action.showOk();
		});
	}
}

@action({ UUID: "com.jmarbutt.t3codedeck.settle" })
export class SettleAction extends ThreadOpAction {
	protected readonly onOp = "settle" as const;
	protected readonly offOp = "unsettle" as const;
	protected isOn(thread: ThreadInfo): boolean {
		return thread.settled;
	}
	protected apply(thread: ThreadInfo, on: boolean): Promise<void> {
		return this.t3.setSettled(thread.id, on);
	}
}

@action({ UUID: "com.jmarbutt.t3codedeck.pin" })
export class PinAction extends ThreadOpAction {
	protected readonly onOp = "pin" as const;
	protected readonly offOp = "unpin" as const;
	protected isOn(thread: ThreadInfo): boolean {
		return thread.pinned;
	}
	protected apply(thread: ThreadInfo, on: boolean): Promise<void> {
		return this.t3.setPinned(thread.id, on);
	}
}
