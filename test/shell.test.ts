import { describe, expect, it } from "vitest";

import { condense, mapThread, parseShellItem, requestDetail, toPendingRequest } from "../src/t3/shell";

const projects = new Map([["p1", { id: "p1", title: "CoolFocus" }]]);
const base = {
	id: "t1",
	projectId: "p1",
	title: "Fix the build",
	status: "completed",
	activityRunStatus: null,
	activeRunId: null,
	pendingRuntimeRequest: null,
	updatedAt: "2026-11-03T10:00:00.000Z",
	archivedAt: null,
	deletedAt: null,
};

describe("mapThread", () => {
	it("maps an idle thread with its project name", () => {
		const t = mapThread(base, projects)!;
		expect(t.info).toMatchObject({ id: "t1", title: "Fix the build", projectName: "CoolFocus", status: "idle", archived: false });
		expect(t.info.updatedAt).toBe(Date.parse("2026-11-03T10:00:00.000Z"));
		expect(t.pending).toBeUndefined();
	});

	it("treats live activity as running", () => {
		expect(mapThread({ ...base, status: "running", activityRunStatus: "running", activeRunId: "r1" }, projects)!.info).toMatchObject({ status: "running", activeRunId: "r1" });
		expect(mapThread({ ...base, status: "queued" }, projects)!.info.status).toBe("running");
	});

	it("treats a blocking pending approval as waiting", () => {
		const t = mapThread({ ...base, status: "waiting", pendingRuntimeRequest: { id: "req1", kind: "command", createdAt: "2026-11-03T10:01:00.000Z" } }, projects)!;
		expect(t.info.status).toBe("waiting");
		expect(t.pending).toMatchObject({ id: "req1", kind: "command", blocking: true });
	});

	it("ignores request kinds the UI does not surface", () => {
		const t = mapThread({ ...base, pendingRuntimeRequest: { id: "r", kind: "auth_refresh", createdAt: "2026-11-03T10:01:00.000Z" } }, projects)!;
		expect(t.pending).toBeUndefined();
		expect(t.info.status).toBe("idle");
	});

	it("maps failures and archived threads", () => {
		expect(mapThread({ ...base, status: "failed" }, projects)!.info.status).toBe("error");
		expect(mapThread({ ...base, archivedAt: "2026-11-03T11:00:00.000Z" }, projects)!.info.archived).toBe(true);
		expect(mapThread(base, projects, "archive")!.info.archived).toBe(true);
	});

	it("rejects garbage", () => {
		expect(mapThread(null, projects)).toBeUndefined();
		expect(mapThread({ title: "no id" }, projects)).toBeUndefined();
	});
});

describe("parseShellItem", () => {
	it("parses snapshot and incremental items", () => {
		expect(parseShellItem({ kind: "snapshot", snapshot: { projects: [1], threads: [2, 3], archivedThreads: [] } })).toEqual({
			kind: "snapshot",
			projects: [1],
			threads: [2, 3],
			archivedThreads: [],
		});
		expect(parseShellItem({ kind: "thread.updated", sequence: 4, location: "active", thread: { id: "x" } })).toEqual({ kind: "thread.updated", location: "active", thread: { id: "x" } });
		expect(parseShellItem({ kind: "thread.removed", threadId: "x" })).toEqual({ kind: "thread.removed", threadId: "x" });
		expect(parseShellItem({ kind: "something-new" })).toEqual({ kind: "unknown" });
	});
});

describe("requestDetail", () => {
	const projection = {
		runtimeRequests: [{ id: "req1", kind: "command", status: "pending", responseCapability: { type: "live" } }],
		turnItems: [{ type: "approval_request", requestId: "req1", requestKind: "command", prompt: "npm   test\n --watch=false" }],
	};

	it("reads the approval prompt and capability", () => {
		expect(requestDetail(projection, "req1")).toEqual({ summary: "npm test --watch=false", respondable: true, pending: true });
		expect(requestDetail({ projection }, "req1")?.summary).toBe("npm test --watch=false");
	});

	it("reads questions and non-live requests", () => {
		const q = {
			runtimeRequests: [{ id: "q1", status: "pending", responseCapability: { type: "message" } }],
			visibleTurnItems: [{ item: { type: "user_input_request", requestId: "q1", questions: [{ id: "a", header: "Pick", question: "Which DB?" }] } }],
		};
		expect(requestDetail(q, "q1")).toEqual({ summary: "Which DB?", respondable: false, pending: true });
	});

	it("returns undefined when the request is unknown", () => {
		expect(requestDetail(projection, "nope")).toBeUndefined();
	});
});

describe("toPendingRequest", () => {
	const thread = mapThread({ ...base, pendingRuntimeRequest: { id: "req1", kind: "file-change", createdAt: "2026-11-03T10:01:00.000Z" } }, projects)!;

	it("falls back to a kind summary without detail", () => {
		expect(toPendingRequest(thread, undefined)).toMatchObject({ requestId: "req1", threadId: "t1", kind: "approval", summary: "Change files" });
	});

	it("drops requests the projection says are resolved", () => {
		expect(toPendingRequest(thread, { summary: "x", respondable: true, pending: false })).toBeUndefined();
	});
});

it("condenses long text", () => {
	expect(condense("a".repeat(100), 10)).toBe(`${"a".repeat(9)}…`);
});
