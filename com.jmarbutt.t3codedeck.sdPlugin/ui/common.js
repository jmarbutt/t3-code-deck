// Shared connection settings, injected into every property inspector so any key can be
// used to pair the plugin with T3 Code. Values are stored in the plugin's global settings.
(function () {
	const html = `
		<details class="t3-connection">
			<summary>T3 Code connection <span id="t3-status">…</span></summary>
			<sdpi-item label="Server">
				<sdpi-textfield setting="serverUrl" global placeholder="http://127.0.0.1:3773"></sdpi-textfield>
			</sdpi-item>
			<sdpi-item label="Token">
				<sdpi-password setting="token" global placeholder="paste from t3 auth session issue"></sdpi-password>
			</sdpi-item>
			<sdpi-item label="">
				<sdpi-button id="t3-pair">Pair with local T3 Code</sdpi-button>
			</sdpi-item>
			<p class="t3-help">
				Pairing runs <code>t3 auth session issue</code> on this computer to create a token
				labelled “Stream Deck” that can read threads and operate them (send, stop, approve).
				Revoke it any time in T3 Code → Settings → Sharing &amp; access.
			</p>
		</details>`;
	const style = `
		<style>
			.t3-connection { margin: 8px 0 12px; }
			.t3-connection summary { cursor: pointer; color: #d0d0d0; font-size: 9pt; padding: 4px 0 6px 4px; }
			#t3-status { color: #9aa0ab; margin-left: 4px; }
			#t3-status.ok { color: #30a46c; }
			#t3-status.bad { color: #e5484d; }
			.t3-help { color: #9aa0ab; font-size: 8pt; line-height: 1.4; margin: 4px 8px 0 4px; }
			.t3-help code { color: #d0d0d0; }
		</style>`;

	function mount() {
		const anchor = document.getElementById("t3-connection") ?? document.body.firstElementChild;
		const holder = document.createElement("div");
		holder.innerHTML = style + html;
		anchor.parentNode.insertBefore(holder, anchor);

		const client = window.SDPIComponents?.streamDeckClient;
		if (!client) return;
		const status = document.getElementById("t3-status");
		const pair = document.getElementById("t3-pair");

		pair.addEventListener("click", () => {
			status.textContent = "pairing…";
			status.className = "";
			client.send("sendToPlugin", { event: "t3.pair" });
		});

		client.sendToPropertyInspector.subscribe((ev) => {
			const payload = ev.payload ?? {};
			if (payload.event !== "t3.status") return;
			status.textContent = payload.text ?? "";
			status.className = payload.ok ? "ok" : "bad";
			const details = document.querySelector(".t3-connection");
			if (details && !payload.ok) details.open = true;
		});
		client.send("sendToPlugin", { event: "t3.status" });
	}

	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
	else mount();
})();
