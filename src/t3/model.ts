/**
 * The plugin's own view of a T3 Code environment. The wire protocol is mapped into
 * these types in one place (see `shell.ts`) so the rest of the plugin never depends on
 * T3 Code's internal schemas directly.
 */

export type ThreadStatus =
	/** An agent turn is in progress. */
	| "running"
	/** The thread is blocked on the user: a permission request or a question. */
	| "waiting"
	/** The last run failed. */
	| "error"
	/** Nothing is running. */
	| "idle";

export type PendingKind = "approval" | "question";

export interface PendingRequest {
	readonly requestId: string;
	readonly threadId: string;
	readonly kind: PendingKind;
	/** Short human summary, e.g. `npm test` or `Edit src/app.ts`. */
	readonly summary: string;
	/** When the request was opened (ms since epoch), used to order the queue. */
	readonly createdAt: number;
}

export interface ThreadInfo {
	readonly id: string;
	readonly title: string;
	readonly projectId: string | undefined;
	readonly projectName: string | undefined;
	readonly status: ThreadStatus;
	/** Last activity (ms since epoch). */
	readonly updatedAt: number;
	/** The id of the in-progress run, needed to interrupt it. */
	readonly activeRunId: string | undefined;
	readonly archived: boolean;
	/** Moved out of the active list ("Settle thread" in T3 Code). */
	readonly settled: boolean;
	readonly pinned: boolean;
	/** Sort key within the pinned section (T3's fractional order key, else the pin time). */
	readonly pinOrder: string | undefined;
}

export type ConnectionState =
	| { readonly kind: "unconfigured" }
	| { readonly kind: "connecting" }
	| { readonly kind: "connected"; readonly environmentLabel: string | undefined }
	| { readonly kind: "unauthorized"; readonly message: string }
	| { readonly kind: "incompatible"; readonly message: string }
	| { readonly kind: "offline"; readonly message: string };

export interface Snapshot {
	readonly connection: ConnectionState;
	readonly environmentId: string | undefined;
	readonly threads: ReadonlyMap<string, ThreadInfo>;
	/** Pending requests, oldest first. */
	readonly pending: readonly PendingRequest[];
}

export const emptySnapshot = (connection: ConnectionState): Snapshot => ({
	connection,
	environmentId: undefined,
	threads: new Map(),
	pending: [],
});

export type ApprovalDecision = "accept" | "acceptForSession" | "acceptAlways" | "decline" | "cancel";
