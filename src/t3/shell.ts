/**
 * Maps T3 Code's orchestration v2 wire data (`orchestration.subscribeShell` items and
 * `orchestration.getThreadProjection` results) onto the plugin's model. Everything that
 * knows T3's field names lives here.
 */
import type { PendingKind, PendingRequest, ThreadInfo, ThreadStatus } from "./model";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const time = (v: unknown): number => {
	const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
	return Number.isFinite(t) ? t : 0;
};

/** Runtime request kinds the web UI does not surface as approvals or questions. */
const IGNORED_REQUEST_KINDS = new Set(["auth_refresh", "dynamic_tool_call"]);

export function requestKind(kind: string | undefined): PendingKind | undefined {
	if (!kind || IGNORED_REQUEST_KINDS.has(kind)) return undefined;
	return kind === "user_input" ? "question" : "approval";
}

const KIND_SUMMARY: Record<string, string> = {
	command: "Run a command",
	"file-read": "Read a file",
	"file-change": "Change files",
	"mcp-elicitation": "MCP request",
	permission: "Permission",
	user_input: "Question",
};

export function fallbackSummary(kind: string | undefined): string {
	return (kind && KIND_SUMMARY[kind]) || "Needs approval";
}

const RUNNING_STATUSES = new Set(["preparing", "queued", "starting", "running"]);

export interface ShellProject {
	id: string;
	title: string;
}

/** A thread from the shell, plus the raw pending request reference (detail is fetched separately). */
export interface ShellThread {
	info: ThreadInfo;
	pending: { id: string; kind: string; createdAt: number; blocking: boolean } | undefined;
}

export function mapThread(raw: unknown, projects: ReadonlyMap<string, ShellProject>, location: "active" | "archive" = "active"): ShellThread | undefined {
	if (!isObj(raw)) return undefined;
	const id = str(raw.id);
	if (!id) return undefined;

	const pendingRaw = isObj(raw.pendingRuntimeRequest) ? raw.pendingRuntimeRequest : undefined;
	const pendingId = str(pendingRaw?.id);
	const pendingKind = str(pendingRaw?.kind);
	const pending =
		pendingId && requestKind(pendingKind)
			? { id: pendingId, kind: pendingKind ?? "permission", createdAt: time(pendingRaw?.createdAt), blocking: pendingRaw?.blocking !== false }
			: undefined;

	const status = str(raw.status);
	const activity = str(raw.activityRunStatus);
	let threadStatus: ThreadStatus;
	if ((pending && pending.blocking) || activity === "waiting" || status === "waiting") threadStatus = "waiting";
	else if ((activity && activity !== "waiting") || (status && RUNNING_STATUSES.has(status))) threadStatus = "running";
	else if (status === "failed") threadStatus = "error";
	else threadStatus = "idle";

	const projectId = str(raw.projectId);
	return {
		info: {
			id,
			title: str(raw.title) ?? "Untitled thread",
			projectId,
			projectName: projectId ? projects.get(projectId)?.title : undefined,
			status: threadStatus,
			updatedAt: time(raw.updatedAt),
			activeRunId: str(raw.activeRunId),
			archived: location === "archive" || raw.archivedAt != null || raw.deletedAt != null,
			settled: raw.settledOverride === "settled",
			pinned: raw.pinnedAt != null,
			pinOrder: str(raw.pinOrderKey) ?? str(raw.pinnedAt),
		},
		pending,
	};
}

export function mapProject(raw: unknown): ShellProject | undefined {
	if (!isObj(raw)) return undefined;
	const id = str(raw.id);
	if (!id) return undefined;
	return { id, title: str(raw.title) ?? "Project" };
}

/** One element of the `orchestration.subscribeShell` stream. */
export type ShellItem =
	| { kind: "synchronized" }
	| { kind: "snapshot"; projects: unknown[]; threads: unknown[]; archivedThreads: unknown[] }
	| { kind: "project.updated"; project: unknown }
	| { kind: "project.removed"; projectId: string }
	| { kind: "thread.updated"; location: "active" | "archive"; thread: unknown }
	| { kind: "thread.removed"; threadId: string }
	| { kind: "unknown" };

export function parseShellItem(raw: unknown): ShellItem {
	if (!isObj(raw)) return { kind: "unknown" };
	switch (raw.kind) {
		case "synchronized":
			return { kind: "synchronized" };
		case "snapshot": {
			const snap = isObj(raw.snapshot) ? raw.snapshot : {};
			return {
				kind: "snapshot",
				projects: Array.isArray(snap.projects) ? snap.projects : [],
				threads: Array.isArray(snap.threads) ? snap.threads : [],
				archivedThreads: Array.isArray(snap.archivedThreads) ? snap.archivedThreads : [],
			};
		}
		case "project.updated":
			return { kind: "project.updated", project: raw.project };
		case "project.removed":
			return str(raw.projectId) ? { kind: "project.removed", projectId: raw.projectId as string } : { kind: "unknown" };
		case "thread.updated":
			return { kind: "thread.updated", location: raw.location === "archive" ? "archive" : "active", thread: raw.thread };
		case "thread.removed":
			return str(raw.threadId) ? { kind: "thread.removed", threadId: raw.threadId as string } : { kind: "unknown" };
		default:
			return { kind: "unknown" };
	}
}

/** Detail for a pending request, read from a thread projection. */
export interface RequestDetail {
	summary: string | undefined;
	/** Whether the request can still be answered live (vs. only by sending a message). */
	respondable: boolean;
	/** Still pending according to the projection. */
	pending: boolean;
}

export function requestDetail(projectionResult: unknown, requestId: string): RequestDetail | undefined {
	const projection = isObj(projectionResult) && isObj(projectionResult.projection) ? projectionResult.projection : projectionResult;
	if (!isObj(projection)) return undefined;

	const requests = Array.isArray(projection.runtimeRequests) ? projection.runtimeRequests : [];
	const request = requests.find((r) => isObj(r) && r.id === requestId) as Obj | undefined;

	const items: unknown[] = [];
	if (Array.isArray(projection.turnItems)) items.push(...projection.turnItems);
	if (Array.isArray(projection.visibleTurnItems)) {
		for (const v of projection.visibleTurnItems) items.push(isObj(v) && isObj(v.item) ? v.item : v);
	}
	const item = items.find((i) => isObj(i) && i.requestId === requestId) as Obj | undefined;

	let summary: string | undefined;
	if (item?.type === "approval_request") {
		summary = str(item.prompt) ?? str(item.reason) ?? (str(item.appName) ? `${item.appName} request` : undefined);
	} else if (item?.type === "user_input_request" && Array.isArray(item.questions)) {
		const q = item.questions.find(isObj);
		summary = str(q?.question) ?? str(q?.header);
	}
	if (!request && !item) return undefined;
	const capability = isObj(request?.responseCapability) ? request.responseCapability : undefined;
	return {
		summary: summary ? condense(summary) : undefined,
		respondable: capability ? capability.type === "live" : true,
		pending: request ? request.status === "pending" : true,
	};
}

/** Collapses whitespace and trims long prompts so they fit a key. */
export function condense(text: string, max = 80): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function toPendingRequest(thread: ShellThread, detail: RequestDetail | undefined): PendingRequest | undefined {
	const p = thread.pending;
	const kind = requestKind(p?.kind);
	if (!p || !kind) return undefined;
	if (detail && !detail.pending) return undefined;
	return {
		requestId: p.id,
		threadId: thread.info.id,
		kind,
		summary: detail?.summary ?? fallbackSummary(p.kind),
		createdAt: p.createdAt,
	};
}
