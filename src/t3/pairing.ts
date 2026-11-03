import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Scopes the plugin needs: read threads, and operate them (send, stop, approve). */
export const REQUIRED_SCOPES = ["orchestration:read", "orchestration:operate"] as const;

export const DEFAULT_SERVER_URL = "http://127.0.0.1:3773";

/** Where T3 Code installs its `t3` command-line wrapper. */
export function findT3Cli(): string | undefined {
	const home = process.env.T3CODE_HOME ?? path.join(os.homedir(), ".t3");
	const candidates =
		process.platform === "win32"
			? [path.join(home, "bin", "t3.cmd"), path.join(home, "bin", "t3.exe"), path.join(home, "bin", "t3.ps1")]
			: [path.join(home, "bin", "t3")];
	return candidates.find((candidate) => existsSync(candidate));
}

/**
 * Issues a scoped bearer token from the T3 Code environment on this computer by running
 * `t3 auth session issue`. The token appears in T3 Code under Settings → Sharing & access,
 * labelled "Stream Deck", where it can be revoked.
 */
export function issueLocalToken(): Promise<string> {
	const cli = findT3Cli();
	if (!cli) {
		return Promise.reject(new Error("T3 Code's t3 command was not found. Open T3 Code once, or paste a token instead."));
	}
	const args = ["auth", "session", "issue", ...REQUIRED_SCOPES.flatMap((s) => ["--scope", s]), "--label", "Stream Deck", "--ttl", "90d", "--token-only"];
	return new Promise((resolve, reject) => {
		execFile(cli, args, { timeout: 60_000, shell: process.platform === "win32" }, (error, stdout, stderr) => {
			if (error) {
				reject(new Error(`t3 auth session issue failed: ${(stderr || error.message).trim().split("\n").slice(-3).join(" ")}`));
				return;
			}
			const token = stdout
				.trim()
				.split(/\r?\n/)
				.map((line) => line.trim())
				.filter(Boolean)
				.at(-1);
			if (!token || /\s/.test(token)) {
				reject(new Error("t3 auth session issue did not print a token."));
				return;
			}
			resolve(token);
		});
	});
}
