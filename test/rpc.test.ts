import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";

import { RpcError, RpcSocket } from "../src/t3/rpc";

let server: WebSocketServer | undefined;

async function serve(handler: (socket: WebSocket, message: Record<string, unknown>) => void): Promise<string> {
	server = new WebSocketServer({ port: 0 });
	await new Promise<void>((resolve) => server!.once("listening", () => resolve()));
	server.on("connection", (socket) => socket.on("message", (data) => handler(socket, JSON.parse(data.toString()))));
	const address = server.address();
	if (typeof address === "string" || !address) throw new Error("no address");
	return `ws://127.0.0.1:${address.port}`;
}

afterEach(async () => {
	await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
	server = undefined;
});

describe("RpcSocket", () => {
	it("resolves a request with the Exit success value", async () => {
		const url = await serve((socket, m) => {
			if (m._tag === "Request") socket.send(JSON.stringify({ _tag: "Exit", requestId: m.id, exit: { _tag: "Success", value: { sequence: 7 } } }));
		});
		const rpc = await RpcSocket.open(url);
		await expect(rpc.request("orchestration.dispatchCommand", { type: "x" })).resolves.toEqual({ sequence: 7 });
		rpc.close();
	});

	it("rejects with the typed error from a Failure cause", async () => {
		const url = await serve((socket, m) => {
			if (m._tag !== "Request") return;
			socket.send(
				JSON.stringify({
					_tag: "Exit",
					requestId: m.id,
					exit: { _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "OrchestrationV2DispatchCommandError", message: "nope" } }] },
				}),
			);
		});
		const rpc = await RpcSocket.open(url);
		const error = await rpc.request("x").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(RpcError);
		expect(error).toMatchObject({ message: "nope", tag: "OrchestrationV2DispatchCommandError" });
		rpc.close();
	});

	it("acks every chunk of a stream and delivers items in order", async () => {
		const acks: unknown[] = [];
		const url = await serve((socket, m) => {
			if (m._tag === "Request") {
				socket.send(JSON.stringify({ _tag: "Chunk", requestId: m.id, values: [1, 2] }));
			} else if (m._tag === "Ack") {
				acks.push(m.requestId);
				if (acks.length === 1) socket.send(JSON.stringify({ _tag: "Chunk", requestId: m.requestId, values: [3] }));
				else socket.send(JSON.stringify({ _tag: "Exit", requestId: m.requestId, exit: { _tag: "Success", value: null } }));
			}
		});
		const rpc = await RpcSocket.open(url);
		const items: unknown[] = [];
		await rpc.stream("orchestration.subscribeShell", {}, (item) => items.push(item)).done;
		expect(items).toEqual([1, 2, 3]);
		expect(acks).toEqual([0, 0]);
		rpc.close();
	});

	it("fails pending requests when the socket closes", async () => {
		const url = await serve((socket) => socket.close());
		const rpc = await RpcSocket.open(url);
		await expect(rpc.request("x")).rejects.toMatchObject({ tag: "Disconnected" });
	});

	it("closes when the peer goes silent", async () => {
		const url = await serve(() => {});
		const rpc = await RpcSocket.open(url, { pingIntervalMs: 20, deadAfterMs: 60 });
		const reason = await new Promise<string>((resolve) => rpc.onClose(resolve));
		expect(reason).toBe("no response from server");
	});
});
