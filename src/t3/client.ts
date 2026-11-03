import { randomUUID } from "node:crypto";

import { emptySnapshot, type ApprovalDecision, type ConnectionState, type PendingRequest, type Snapshot, type ThreadInfo } from "./model";
import { RpcError, RpcSocket, redactUrl, type StreamHandle } from "./rpc";
import type { T3Service } from "./service";
import { mapProject, mapThread, parseShellItem, requestDetail, toPendingRequest, type RequestDetail, type ShellProject, type ShellThread } from "./shell";

/**
 * Skip threads that settled before today and idle subagents: the full history can be
 * thousands of threads (several MB), and the deck only cares about recent work.
 */
const SHELL_SUBSCRIPTION = { requestCompletionMarker: true, omitOlderSettled: true, omitIdleSubagents: true };

/** The orchestration protocol version this plugin speaks. */
export const ORCHESTRATION_PROTOCOL_VERSION = 2;

export interface ConnectionConfig {
	serverUrl: string;
	token: string | undefined;
}

export interface Logger {
	debug(message: string): void;
	info(message: string): void;
	warn(message: string): void;
	error(message: string): void;
}

export interface T3ConnectionOptions {
	logger: Logger;
	/** Called when the server rejects the token. Return a new token to retry with, or undefined. */
	onUnauthorized?: () => Promise<string | undefined>;
	fetch?: typeof fetch;
}

class AuthError extends Error {}
class IncompatibleError extends Error {}

const sleep = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener("abort", () => {
			clearTimeout(timer);
			resolve();
		});
	});

export class T3Connection implements T3Service {
	#config: ConnectionConfig = { serverUrl: "", token: undefined };
	#snapshot: Snapshot = emptySnapshot({ kind: "unconfigured" });
	readonly #listeners = new Set<(s: Snapshot) => void>();
	#abort: AbortController | undefined;
	#socket: RpcSocket | undefined;
	#environmentId: string | undefined;
	#environmentLabel: string | undefined;
	#supportsThreadStop = true;

	// Shell state
	readonly #projects = new Map<string, ShellProject>();
	readonly #threads = new Map<string, ShellThread>();
	readonly #details = new Map<string, RequestDetail | "loading">();
	/** Requests answered from this plugin, hidden until the shell confirms. */
	readonly #answered = new Set<string>();
	#emitTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly options: T3ConnectionOptions) {}

	get snapshot(): Snapshot {
		return this.#snapshot;
	}

	get config(): ConnectionConfig {
		return this.#config;
	}

	onChange(listener: (snapshot: Snapshot) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Applies new settings, reconnecting only when they changed. */
	configure(config: ConnectionConfig): void {
		const next = { serverUrl: normalizeBaseUrl(config.serverUrl), token: config.token?.trim() || undefined };
		if (this.#abort && next.serverUrl === this.#config.serverUrl && next.token === this.#config.token) return;
		this.#config = next;
		this.#stop();
		if (!next.token) {
			this.#setConnection({ kind: "unconfigured" });
			return;
		}
		const abort = new AbortController();
		this.#abort = abort;
		void this.#run(abort.signal);
	}

	dispose(): void {
		this.#stop();
	}

	// ---------------------------------------------------------------------------------------------
	// Commands
	// ---------------------------------------------------------------------------------------------

	async respond(request: PendingRequest, decision: ApprovalDecision): Promise<void> {
		await this.#dispatch({
			type: "runtime-request.respond",
			commandId: randomUUID(),
			threadId: request.threadId,
			requestId: request.requestId,
			decision,
		});
		this.#answered.add(request.requestId);
		this.#scheduleEmit(0);
	}

	async sendMessage(threadId: string, text: string): Promise<void> {
		const thread = this.#threads.get(threadId)?.info;
		const busy = thread?.status === "running" || thread?.status === "waiting";
		await this.#dispatch({
			type: "message.dispatch",
			commandId: randomUUID(),
			createdBy: "user",
			creationSource: "web",
			threadId,
			messageId: randomUUID(),
			text,
			attachments: [],
			dispatchMode: { type: busy ? "queue_after_active" : "start_immediately" },
		});
	}

	async interrupt(thread: ThreadInfo): Promise<void> {
		if (this.#supportsThreadStop) {
			await this.#dispatch({ type: "thread.stop", commandId: randomUUID(), threadId: thread.id });
			return;
		}
		if (!thread.activeRunId) throw new Error("Thread has no active run");
		await this.#dispatch({ type: "run.interrupt", commandId: randomUUID(), threadId: thread.id, runId: thread.activeRunId, holdQueue: true });
	}

	async setSettled(threadId: string, settled: boolean): Promise<void> {
		await this.#dispatch(
			settled
				? { type: "thread.settle", commandId: randomUUID(), threadId }
				: { type: "thread.unsettle", commandId: randomUUID(), threadId, reason: "user" },
		);
	}

	async setPinned(threadId: string, pinned: boolean): Promise<void> {
		await this.#dispatch({ type: pinned ? "thread.pin" : "thread.unpin", commandId: randomUUID(), threadId });
	}

	threadUrl(threadId: string): string | undefined {
		if (!this.#environmentId) return undefined;
		return `t3code://threads/${encodeURIComponent(this.#environmentId)}/${encodeURIComponent(threadId)}`;
	}

	appUrl(): string {
		return "t3code://";
	}

	async #dispatch(command: Record<string, unknown>): Promise<void> {
		const socket = this.#socket;
		if (!socket?.isOpen) throw new Error("Not connected to T3 Code");
		this.options.logger.info(`dispatch ${String(command.type)} thread=${String(command.threadId)}`);
		await socket.request("orchestration.dispatchCommand", command);
	}

	// ---------------------------------------------------------------------------------------------
	// Connection loop
	// ---------------------------------------------------------------------------------------------

	#stop(): void {
		this.#abort?.abort();
		this.#abort = undefined;
		this.#socket?.close();
		this.#socket = undefined;
	}

	async #run(signal: AbortSignal): Promise<void> {
		let attempt = 0;
		let triedRepair = false;
		while (!signal.aborted) {
			if (this.#snapshot.connection.kind !== "connected") this.#setConnection({ kind: "connecting" });
			let delay: number;
			try {
				let synced = false;
				await this.#session(signal, () => {
					synced = true;
					attempt = 0;
					triedRepair = false;
				});
				delay = synced ? 1_000 : Math.min(30_000, 1_000 * 2 ** attempt++);
			} catch (error) {
				if (signal.aborted) return;
				const message = error instanceof Error ? error.message : String(error);
				if (error instanceof IncompatibleError) {
					this.options.logger.error(message);
					this.#setConnection({ kind: "incompatible", message });
					delay = 60_000;
				} else if (error instanceof AuthError) {
					this.options.logger.warn(`Unauthorized: ${message}`);
					if (!triedRepair && this.options.onUnauthorized) {
						triedRepair = true;
						const token = await this.options.onUnauthorized().catch(() => undefined);
						// With a new token the caller calls configure(), which aborts this loop and starts another.
						if (token || signal.aborted) return;
					}
					this.#setConnection({ kind: "unauthorized", message });
					delay = 30_000;
				} else {
					this.options.logger.warn(`Connection failed: ${message}`);
					this.#setConnection({ kind: "offline", message });
					delay = Math.min(30_000, 1_000 * 2 ** attempt);
					attempt++;
				}
			}
			if (signal.aborted) return;
			this.#socket = undefined;
			await sleep(delay, signal);
		}
	}

	/** One connected session; resolves when the socket closes. */
	async #session(signal: AbortSignal, onSynced: () => void): Promise<void> {
		const base = this.#config.serverUrl;
		const doFetch = this.options.fetch ?? fetch;

		// 1. Environment descriptor (unauthenticated): protocol version, id, label.
		const envResponse = await doFetch(`${base}/.well-known/t3/environment`, { signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
		if (!envResponse.ok) throw new Error(`T3 Code returned ${envResponse.status} for its environment descriptor`);
		const env = (await envResponse.json()) as Record<string, unknown>;
		if (env.orchestrationProtocolVersion !== ORCHESTRATION_PROTOCOL_VERSION) {
			throw new IncompatibleError(
				`T3 Code speaks orchestration protocol ${String(env.orchestrationProtocolVersion)}; this plugin supports ${ORCHESTRATION_PROTOCOL_VERSION}.`,
			);
		}
		this.#environmentId = typeof env.environmentId === "string" ? env.environmentId : undefined;
		this.#environmentLabel = typeof env.label === "string" ? env.label : undefined;
		const capabilities = (env.capabilities ?? {}) as Record<string, unknown>;
		this.#supportsThreadStop = capabilities.threadStop !== false;

		// 2. Exchange the bearer token for a short-lived WebSocket ticket.
		const ticketResponse = await doFetch(`${base}/api/auth/websocket-ticket/rpc`, {
			method: "POST",
			headers: { authorization: `Bearer ${this.#config.token}` },
			signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
		});
		if (ticketResponse.status === 401 || ticketResponse.status === 403) {
			const body = (await ticketResponse.json().catch(() => ({}))) as Record<string, unknown>;
			throw new AuthError(String(body.reason ?? body.message ?? `HTTP ${ticketResponse.status}`));
		}
		if (!ticketResponse.ok) throw new Error(`Ticket request failed with HTTP ${ticketResponse.status}`);
		const { ticket } = (await ticketResponse.json()) as { ticket?: string };
		if (!ticket) throw new Error("T3 Code did not return a WebSocket ticket");

		// 3. Open the socket.
		const wsUrl = `${base.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket)}`;
		this.options.logger.info(`Connecting to ${redactUrl(wsUrl)}`);
		const socket = await RpcSocket.open(wsUrl);
		if (signal.aborted) {
			socket.close();
			return;
		}
		this.#socket = socket;
		const closed = new Promise<string>((resolve) => socket.onClose(resolve));

		// 4. Subscribe to the shell: every thread, its status, and its pending request.
		this.#projects.clear();
		this.#threads.clear();
		let shell: StreamHandle | undefined;
		const synced = new Promise<void>((resolve) => {
			shell = socket.stream("orchestration.subscribeShell", SHELL_SUBSCRIPTION, (raw) => {
				const item = parseShellItem(raw);
				this.#applyShellItem(item);
				if (item.kind === "synchronized") resolve();
			});
		});
		shell!.done.then(
			() => socket.close("shell stream ended"),
			(error: unknown) => {
				if (error instanceof RpcError && error.tag === "EnvironmentAuthorizationError") {
					this.options.logger.error(`Token is missing a scope: ${error.message}`);
				}
				socket.close(`shell stream failed: ${String(error)}`);
			},
		);
		await Promise.race([synced, closed]);
		if (socket.isOpen) {
			this.#setConnection({ kind: "connected", environmentLabel: this.#environmentLabel });
			onSynced();
		}
		const reason = await closed;
		if (!signal.aborted) this.options.logger.warn(`Disconnected: ${reason}`);
		if (!signal.aborted) this.#setConnection({ kind: "offline", message: reason });
	}

	// ---------------------------------------------------------------------------------------------
	// Shell state
	// ---------------------------------------------------------------------------------------------

	#applyShellItem(item: ReturnType<typeof parseShellItem>): void {
		switch (item.kind) {
			case "snapshot": {
				for (const raw of item.projects) {
					const project = mapProject(raw);
					if (project) this.#projects.set(project.id, project);
				}
				// A follow-up snapshot with no threads only refreshes project identity.
				if (item.threads.length === 0 && item.archivedThreads.length === 0 && this.#threads.size > 0) break;
				this.#threads.clear();
				for (const raw of item.threads) this.#upsertThread(raw, "active");
				break;
			}
			case "project.updated": {
				const project = mapProject(item.project);
				if (project) {
					this.#projects.set(project.id, project);
					// Re-label threads in this project.
					for (const [id, t] of this.#threads) {
						if (t.info.projectId === project.id) this.#threads.set(id, { ...t, info: { ...t.info, projectName: project.title } });
					}
				}
				break;
			}
			case "project.removed":
				this.#projects.delete(item.projectId);
				break;
			case "thread.updated":
				if (item.location === "archive") {
					const id = (item.thread as { id?: unknown } | undefined)?.id;
					if (typeof id === "string") this.#threads.delete(id);
				} else {
					this.#upsertThread(item.thread, "active");
				}
				break;
			case "thread.removed":
				this.#threads.delete(item.threadId);
				break;
			default:
				return;
		}
		this.#scheduleEmit();
	}

	#upsertThread(raw: unknown, location: "active" | "archive"): void {
		const thread = mapThread(raw, this.#projects, location);
		if (!thread) return;
		this.#threads.set(thread.info.id, thread);
		const requestId = thread.pending?.id;
		if (requestId && !this.#details.has(requestId)) void this.#loadDetail(thread.info.id, requestId);
	}

	async #loadDetail(threadId: string, requestId: string): Promise<void> {
		const socket = this.#socket;
		if (!socket?.isOpen) return;
		this.#details.set(requestId, "loading");
		try {
			const result = await socket.request("orchestration.getThreadProjection", { threadId });
			const detail = requestDetail(result, requestId);
			if (detail) this.#details.set(requestId, detail);
			else this.#details.delete(requestId);
		} catch (error) {
			this.options.logger.debug(`Could not load request detail for ${threadId}: ${String(error)}`);
			this.#details.delete(requestId);
		}
		this.#scheduleEmit();
	}

	#scheduleEmit(delay = 30): void {
		if (this.#emitTimer) return;
		this.#emitTimer = setTimeout(() => {
			this.#emitTimer = undefined;
			this.#emit();
		}, delay);
	}

	#emit(): void {
		const threads = new Map<string, ThreadInfo>();
		const pending: PendingRequest[] = [];
		const livePendingIds = new Set<string>();
		for (const [id, thread] of this.#threads) {
			let info = thread.info;
			const requestId = thread.pending?.id;
			if (requestId) {
				livePendingIds.add(requestId);
				const detail = this.#details.get(requestId);
				const resolved = detail === "loading" ? undefined : detail;
				const answered = this.#answered.has(requestId);
				const request = answered || (resolved && !resolved.respondable && thread.pending?.kind !== "user_input") ? undefined : toPendingRequest(thread, resolved);
				if (request) pending.push(request);
				else if (answered && info.status === "waiting") info = { ...info, status: "running" };
			}
			threads.set(id, info);
		}
		// Forget detail and answered markers for requests that are no longer pending.
		for (const id of this.#details.keys()) if (!livePendingIds.has(id)) this.#details.delete(id);
		for (const id of this.#answered) if (!livePendingIds.has(id)) this.#answered.delete(id);

		pending.sort((a, b) => a.createdAt - b.createdAt);
		this.#publish({ ...this.#snapshot, environmentId: this.#environmentId, threads, pending });
	}

	#setConnection(connection: ConnectionState): void {
		const current = this.#snapshot.connection;
		if (JSON.stringify(current) === JSON.stringify(connection)) return;
		this.#publish({ ...this.#snapshot, connection });
	}

	#publish(snapshot: Snapshot): void {
		this.#snapshot = snapshot;
		for (const listener of this.#listeners) {
			try {
				listener(snapshot);
			} catch (error) {
				this.options.logger.error(`Listener failed: ${String(error)}`);
			}
		}
	}
}

export function normalizeBaseUrl(url: string): string {
	let value = url.trim() || "http://127.0.0.1:3773";
	if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
	return value.replace(/\/+$/, "");
}
