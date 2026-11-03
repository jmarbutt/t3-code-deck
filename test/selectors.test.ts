import { describe, expect, it } from "vitest";

import type { Snapshot, ThreadInfo } from "../src/t3/model";
import { orderedThreads, pickerThreads, pinnedThreads } from "../src/t3/selectors";
import { mapThread } from "../src/t3/shell";

const thread = (id: string, over: Partial<ThreadInfo> = {}): ThreadInfo => ({
	id,
	title: id,
	projectId: undefined,
	projectName: undefined,
	status: "idle",
	updatedAt: 0,
	activeRunId: undefined,
	archived: false,
	settled: false,
	pinned: false,
	pinOrder: undefined,
	...over,
});
const snap = (threads: ThreadInfo[]): Snapshot => ({
	connection: { kind: "connected", environmentLabel: undefined },
	environmentId: "env",
	threads: new Map(threads.map((t) => [t.id, t])),
	pending: [],
});

describe("settled and pinned", () => {
	it("maps settledOverride and pinnedAt from the shell", () => {
		const t = mapThread({ id: "a", settledOverride: "settled", pinnedAt: "2026-11-03T10:00:00.000Z", pinOrderKey: "a0" }, new Map())!;
		expect(t.info).toMatchObject({ settled: true, pinned: true, pinOrder: "a0" });
		expect(mapThread({ id: "b", settledOverride: "active", pinnedAt: null }, new Map())!.info).toMatchObject({ settled: false, pinned: false });
	});

	it("leaves idle settled threads out of the active board but keeps live ones", () => {
		const s = snap([thread("idle-settled", { settled: true }), thread("running-settled", { settled: true, status: "running" }), thread("plain")]);
		expect(orderedThreads(s).map((t) => t.id)).toEqual(["running-settled", "plain"]);
	});

	it("orders pinned threads by their pin order key", () => {
		const s = snap([thread("x", { pinned: true, pinOrder: "a2" }), thread("y"), thread("z", { pinned: true, pinOrder: "a1" })]);
		expect(pinnedThreads(s).map((t) => t.id)).toEqual(["z", "x"]);
	});

	it("lists settled threads last in pickers", () => {
		const s = snap([thread("s", { settled: true, updatedAt: 9 }), thread("a", { updatedAt: 1 })]);
		expect(pickerThreads(s).map((t) => t.id)).toEqual(["a", "s"]);
	});
});
