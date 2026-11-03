// Connects to a T3 Code server read-only and prints what the plugin would show.
// Usage: T3_TOKEN=... [T3_URL=http://127.0.0.1:3773] npx tsx scripts/smoke.ts
import { T3Connection } from "../src/t3/client";
import { counts, orderedThreads } from "../src/t3/selectors";

const token = process.env.T3_TOKEN;
if (!token) throw new Error("Set T3_TOKEN");
const quiet = { debug() {}, info: console.log, warn: console.warn, error: console.error };
const t3 = new T3Connection({ logger: quiet });
let printed = false;
t3.onChange((s) => {
	console.log(`connection: ${JSON.stringify(s.connection)}`);
	if (s.connection.kind !== "connected" || printed || s.threads.size === 0) return;
	printed = true;
	setTimeout(() => {
		const snap = t3.snapshot;
		console.log(`env=${snap.environmentId} threads=${snap.threads.size}`, counts(snap));
		for (const t of orderedThreads(snap).slice(0, 12)) console.log(` ${t.status.padEnd(7)} ${t.projectName ?? "-"} · ${t.title} (run=${t.activeRunId ?? "-"})`);
		console.log("pending:", snap.pending);
		console.log("thread url sample:", t3.threadUrl(orderedThreads(snap)[0]?.id ?? "x"));
		t3.dispose();
		process.exit(0);
	}, 2500);
});
t3.configure({ serverUrl: process.env.T3_URL ?? "http://127.0.0.1:3773", token });
setTimeout(() => {
	console.error("timed out");
	process.exit(1);
}, 20000);
