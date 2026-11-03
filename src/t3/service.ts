import type { ApprovalDecision, PendingRequest, Snapshot, ThreadInfo } from "./model";

/** What the Stream Deck actions need from a T3 Code connection. */
export interface T3Service {
	readonly snapshot: Snapshot;
	/** Subscribe to snapshot changes. Returns an unsubscribe function. */
	onChange(listener: (snapshot: Snapshot) => void): () => void;
	respond(request: PendingRequest, decision: ApprovalDecision): Promise<void>;
	sendMessage(threadId: string, text: string): Promise<void>;
	interrupt(thread: ThreadInfo): Promise<void>;
	/** Settle (move out of the active list) or un-settle a thread. */
	setSettled(threadId: string, settled: boolean): Promise<void>;
	/** Pin or unpin a thread. Pinning un-settles it; settling removes its pin. */
	setPinned(threadId: string, pinned: boolean): Promise<void>;
	/** A URL that opens the thread in T3 Code. */
	threadUrl(threadId: string): string | undefined;
	/** A URL that brings T3 Code to the front. */
	appUrl(): string;
}
