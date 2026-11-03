/**
 * A minimal client for Effect RPC's JSON WebSocket protocol (effect 4.x,
 * `RpcSerialization.layerJson`), which is what T3 Code's `/ws` endpoint speaks.
 *
 * Wire format, one JSON message per text frame (arrays of messages are also accepted):
 *   client → server  {_tag:"Request", id, tag, payload, headers:[]} | {_tag:"Ack", requestId}
 *                    {_tag:"Interrupt", requestId} | {_tag:"Ping"}
 *   server → client  {_tag:"Chunk", requestId, values:[…]} | {_tag:"Exit", requestId, exit}
 *                    {_tag:"Defect", defect} | {_tag:"Pong"} | {_tag:"ClientProtocolError", …}
 *
 * Streams are back-pressured: the server waits for an Ack after every Chunk.
 *
 * Uses the `ws` package rather than Node's built-in WebSocket: T3 Code compresses frames
 * (permessage-deflate) and its shell snapshot can be several MB, which the built-in client
 * rejects with a 1006 close.
 */
import WebSocket from "ws";

export class RpcError extends Error {
	constructor(
		message: string,
		readonly tag: string | undefined,
		readonly detail: unknown,
	) {
		super(message);
		this.name = "RpcError";
	}
}

type Exit = { _tag: "Success"; value: unknown } | { _tag: "Failure"; cause: unknown };

interface Pending {
	readonly onChunk?: (values: unknown[]) => void;
	readonly resolve: (value: unknown) => void;
	readonly reject: (error: Error) => void;
}

export interface StreamHandle {
	/** Resolves when the stream ends normally, rejects on failure or socket loss. */
	readonly done: Promise<void>;
	cancel(): void;
}

export interface RpcSocketOptions {
	pingIntervalMs?: number;
	/** Close the socket if nothing at all is received for this long. */
	deadAfterMs?: number;
}

/** Turns an Effect `Exit` failure cause into an Error with the typed error's `_tag` and message. */
export function causeToError(cause: unknown): RpcError {
	const parts = Array.isArray(cause) ? cause : [cause];
	for (const part of parts) {
		if (!part || typeof part !== "object") continue;
		const p = part as Record<string, unknown>;
		if (p._tag === "Fail") {
			const error = (p.error ?? {}) as Record<string, unknown>;
			const tag = typeof error._tag === "string" ? error._tag : undefined;
			const message = typeof error.message === "string" ? error.message : (tag ?? "Request failed");
			return new RpcError(message, tag, error);
		}
		if (p._tag === "Die") {
			const defect = p.defect as Record<string, unknown> | string | undefined;
			const message = typeof defect === "string" ? defect : typeof defect?.message === "string" ? defect.message : "Server defect";
			return new RpcError(message, "Die", defect);
		}
		if (p._tag === "Interrupt") return new RpcError("Interrupted", "Interrupt", p);
	}
	return new RpcError("Request failed", undefined, cause);
}

export class RpcSocket {
	readonly #ws: WebSocket;
	readonly #pending = new Map<number, Pending>();
	#nextId = 0;
	#lastFrameAt = Date.now();
	#timer: ReturnType<typeof setInterval> | undefined;
	#closed = false;
	readonly #closeListeners: Array<(reason: string) => void> = [];

	private constructor(ws: WebSocket, options: RpcSocketOptions) {
		this.#ws = ws;
		const pingEvery = options.pingIntervalMs ?? 5_000;
		const deadAfter = options.deadAfterMs ?? 15_000;
		ws.on("message", (data, isBinary) => this.#onFrame(isBinary ? undefined : data.toString()));
		ws.on("close", (code, reason) => this.#shutdown(`socket closed (${code}${reason.length ? `: ${reason.toString()}` : ""})`));
		ws.on("error", (error) => this.#shutdown(`socket error: ${error.message}`));
		this.#timer = setInterval(() => {
			if (Date.now() - this.#lastFrameAt > deadAfter) {
				this.close("no response from server");
				return;
			}
			this.#send({ _tag: "Ping" });
		}, pingEvery);
	}

	/** Opens a socket and resolves once it is connected. */
	static open(url: string, options: RpcSocketOptions = {}): Promise<RpcSocket> {
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(url, { maxPayload: 256 * 1024 * 1024, handshakeTimeout: 10_000 });
			const fail = (error: Error) => reject(new Error(`Could not open WebSocket to ${redactUrl(url)}: ${error.message}`));
			ws.once("error", fail);
			ws.once("unexpected-response", (_req, res) => {
				ws.off("error", fail);
				reject(new Error(`WebSocket upgrade to ${redactUrl(url)} failed with HTTP ${res.statusCode}`));
			});
			ws.once("open", () => {
				ws.off("error", fail);
				resolve(new RpcSocket(ws, options));
			});
		});
	}

	get isOpen(): boolean {
		return !this.#closed && this.#ws.readyState === WebSocket.OPEN;
	}

	onClose(listener: (reason: string) => void): void {
		if (this.#closed) listener("closed");
		else this.#closeListeners.push(listener);
	}

	/** Calls a non-streaming RPC and resolves with its success value. */
	request<T = unknown>(tag: string, payload: unknown = {}): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			if (!this.isOpen) return reject(new RpcError("Not connected", "Disconnected", undefined));
			const id = this.#nextId++;
			this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
			this.#send({ _tag: "Request", id, tag, payload, headers: [] });
		});
	}

	/** Calls a streaming RPC; `onItem` receives each element of each chunk. */
	stream(tag: string, payload: unknown, onItem: (item: unknown) => void): StreamHandle {
		const id = this.#nextId++;
		const done = new Promise<void>((resolve, reject) => {
			if (!this.isOpen) return reject(new RpcError("Not connected", "Disconnected", undefined));
			this.#pending.set(id, {
				onChunk: (values) => {
					for (const value of values) {
						try {
							onItem(value);
						} catch (error) {
							// A bad item must not stall the stream; the caller logs inside onItem.
							void error;
						}
					}
				},
				resolve: () => resolve(),
				reject,
			});
			this.#send({ _tag: "Request", id, tag, payload, headers: [] });
		});
		return {
			done,
			cancel: () => {
				if (this.#pending.has(id)) this.#send({ _tag: "Interrupt", requestId: id });
			},
		};
	}

	close(reason = "closed by client"): void {
		if (this.#closed) return;
		try {
			this.#ws.close(1000);
		} catch {
			// ignore
		}
		this.#shutdown(reason);
	}

	#send(message: unknown): void {
		if (this.#ws.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
	}

	#onFrame(data: unknown): void {
		this.#lastFrameAt = Date.now();
		if (typeof data !== "string") return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(data);
		} catch {
			return;
		}
		for (const message of Array.isArray(parsed) ? parsed : [parsed]) this.#onMessage(message as Record<string, unknown>);
	}

	#onMessage(message: Record<string, unknown>): void {
		switch (message._tag) {
			case "Chunk": {
				const id = Number(message.requestId);
				const pending = this.#pending.get(id);
				// Always ack, or the server's stream stalls.
				this.#send({ _tag: "Ack", requestId: message.requestId });
				pending?.onChunk?.(Array.isArray(message.values) ? message.values : []);
				return;
			}
			case "Exit": {
				const id = Number(message.requestId);
				const pending = this.#pending.get(id);
				if (!pending) return;
				this.#pending.delete(id);
				const exit = message.exit as Exit;
				if (exit?._tag === "Success") pending.resolve(exit.value);
				else pending.reject(causeToError(exit?.cause));
				return;
			}
			case "Defect": {
				const error = new RpcError("Server protocol defect", "Defect", message.defect);
				for (const pending of this.#pending.values()) pending.reject(error);
				this.#pending.clear();
				return;
			}
			case "ClientProtocolError": {
				const ids = Array.isArray(message.requestIds) ? message.requestIds : [];
				const error = new RpcError("Client protocol error", "ClientProtocolError", message.error);
				for (const rawId of ids) {
					const id = Number(rawId);
					this.#pending.get(id)?.reject(error);
					this.#pending.delete(id);
				}
				return;
			}
			default:
				return; // Pong and anything unknown
		}
	}

	#shutdown(reason: string): void {
		if (this.#closed) return;
		this.#closed = true;
		if (this.#timer) clearInterval(this.#timer);
		const error = new RpcError(`Disconnected: ${reason}`, "Disconnected", undefined);
		for (const pending of this.#pending.values()) pending.reject(error);
		this.#pending.clear();
		for (const listener of this.#closeListeners.splice(0)) listener(reason);
	}
}

/** Hides the WebSocket ticket when a URL is logged. */
export function redactUrl(url: string): string {
	return url.replace(/(wsTicket=)[^&]+/, "$1…");
}
