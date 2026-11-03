import type { PendingRequest, Snapshot, ThreadInfo } from "./model";

const statusRank: Record<ThreadInfo["status"], number> = { waiting: 0, running: 1, error: 2, idle: 3 };

/**
 * Threads ordered for the "Nth most active" key: threads that need the user first,
 * then running, then failed, then idle; most recently updated first within each group.
 * Settled threads are left out unless they are running or waiting.
 */
export function orderedThreads(snapshot: Snapshot): ThreadInfo[] {
	return [...snapshot.threads.values()]
		.filter((t) => !t.archived && (!t.settled || t.status === "running" || t.status === "waiting"))
		.sort((a, b) => statusRank[a.status] - statusRank[b.status] || b.updatedAt - a.updatedAt);
}

/** Pinned threads in T3 Code's pinned-section order. */
export function pinnedThreads(snapshot: Snapshot): ThreadInfo[] {
	return [...snapshot.threads.values()]
		.filter((t) => t.pinned && !t.archived)
		.sort((a, b) => (a.pinOrder ?? "").localeCompare(b.pinOrder ?? "") || a.id.localeCompare(b.id));
}

/** Every listed thread for pickers: unsettled first, then settled, newest first. */
export function pickerThreads(snapshot: Snapshot): ThreadInfo[] {
	return [...snapshot.threads.values()]
		.filter((t) => !t.archived)
		.sort((a, b) => Number(a.settled) - Number(b.settled) || b.updatedAt - a.updatedAt);
}

/** The thread a "most recently active" key targets: the newest running or waiting thread, else the newest thread. */
export function activeThread(snapshot: Snapshot): ThreadInfo | undefined {
	const threads = [...snapshot.threads.values()].filter((t) => !t.archived);
	const live = threads.filter((t) => t.status === "running" || t.status === "waiting");
	const pool = live.length > 0 ? live : threads;
	return pool.sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

export function pendingApprovals(snapshot: Snapshot, threadId?: string): PendingRequest[] {
	return snapshot.pending.filter((p) => p.kind === "approval" && (threadId === undefined || p.threadId === threadId));
}

export function pendingFor(snapshot: Snapshot, threadId: string): PendingRequest[] {
	return snapshot.pending.filter((p) => p.threadId === threadId);
}

export function counts(snapshot: Snapshot): { running: number; waiting: number } {
	let running = 0;
	let waiting = 0;
	for (const t of snapshot.threads.values()) {
		if (t.archived) continue;
		if (t.status === "running") running++;
		else if (t.status === "waiting") waiting++;
	}
	return { running, waiting };
}

export function threadLabel(thread: ThreadInfo | undefined): string | undefined {
	if (!thread) return undefined;
	return thread.projectName ? `${thread.projectName} · ${thread.title}` : thread.title;
}
