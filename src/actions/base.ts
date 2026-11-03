import streamDeck, {
	SingletonAction,
	type Action,
	type DidReceiveSettingsEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

import type { Snapshot } from "../t3/model";
import type { T3Service } from "../t3/service";

/**
 * A key whose face is derived from the live T3 Code snapshot plus its own settings.
 * Subclasses implement `face()`; this class tracks visible instances and their settings,
 * re-renders on every snapshot change, and skips `setImage` when nothing changed.
 */
export abstract class LiveAction<S extends JsonObject> extends SingletonAction<S> {
	protected readonly settingsById = new Map<string, S>();
	readonly #lastFace = new Map<string, string>();

	constructor(protected readonly t3: T3Service) {
		super();
		t3.onChange(() => this.renderAll());
	}

	/** Returns the SVG data URL (or a string description for dials) for one instance. */
	protected abstract face(action: Action<S>, settings: S, snapshot: Snapshot): string;

	/** Dials override this to draw feedback instead of an image. */
	protected async paint(action: Action<S>, face: string): Promise<void> {
		if (action.isKey()) await action.setImage(face);
	}

	override async onWillAppear(ev: WillAppearEvent<S>): Promise<void> {
		this.settingsById.set(ev.action.id, ev.payload.settings);
		this.#lastFace.delete(ev.action.id);
		await this.render(ev.action);
	}

	override onWillDisappear(ev: WillDisappearEvent<S>): void {
		this.settingsById.delete(ev.action.id);
		this.#lastFace.delete(ev.action.id);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<S>): Promise<void> {
		this.settingsById.set(ev.action.id, ev.payload.settings);
		await this.render(ev.action);
	}

	protected settingsOf(action: Action<S>): S {
		return this.settingsById.get(action.id) ?? ({} as S);
	}

	protected async render(action: Action<S>): Promise<void> {
		const face = this.face(action, this.settingsOf(action), this.t3.snapshot);
		if (this.#lastFace.get(action.id) === face) return;
		this.#lastFace.set(action.id, face);
		try {
			await this.paint(action, face);
		} catch (error) {
			streamDeck.logger.warn(`Failed to paint ${this.manifestId}: ${String(error)}`);
		}
	}

	protected renderAll(): void {
		for (const action of this.actions) void this.render(action);
	}

	/** Briefly show a different face (e.g. a success flash), then return to the live face. */
	protected async flash(action: Action<S>, face: string, ms = 700): Promise<void> {
		this.#lastFace.set(action.id, face);
		await this.paint(action, face);
		setTimeout(() => {
			this.#lastFace.delete(action.id);
			void this.render(action);
		}, ms);
	}

	protected get stale(): boolean {
		return this.t3.snapshot.connection.kind !== "connected";
	}
}

/** Run an operation for a key press, showing the Stream Deck alert triangle if it fails. */
export async function guarded<S extends JsonObject>(action: Action<S>, op: () => Promise<boolean | void>): Promise<void> {
	const alert = async () => {
		if (action.isKey() || action.isDial()) await action.showAlert();
	};
	try {
		const result = await op();
		if (result === false) await alert();
	} catch (error) {
		streamDeck.logger.error(String(error instanceof Error ? (error.stack ?? error.message) : error));
		await alert();
	}
}
