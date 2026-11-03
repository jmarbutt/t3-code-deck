import { describe, expect, it } from "vitest";

import { approvalKey, escapeXml, threadKey, wrap } from "../src/render/svg";

describe("wrap", () => {
	it("wraps words and truncates with an ellipsis", () => {
		expect(wrap("one two three four", 9, 2)).toEqual(["one two", "three…"]);
	});
	it("hard-splits long words", () => {
		expect(wrap("abcdefghij", 4, 5)).toEqual(["abcd", "efgh", "ij"]);
	});
});

describe("faces", () => {
	it("escapes user text", () => {
		expect(escapeXml(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
		const url = threadKey({ title: "<script>", status: "running" });
		expect(decodeURIComponent(url)).toContain("&lt;script&gt;");
		expect(url.startsWith("data:image/svg+xml")).toBe(true);
	});
	it("shows the pending summary on approval keys", () => {
		expect(decodeURIComponent(approvalKey({ decision: "approve", summary: "npm test", count: 2 }))).toContain("npm test");
		expect(decodeURIComponent(approvalKey({ decision: "deny", count: 0 }))).toContain("nothing pending");
	});
});
