window.__ModuleLoader__.load({
	id: "dsh-legion",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const react = require("react");
		const { jsx, jsxs } = require("react/jsx-runtime");

		/**
		 * dsh-legion, browser half.
		 *
		 * Registers a "Legion" page in Harness's own right sidebar that shows the Legion of One
		 * sand table, and listens to Legion's feed. When a program that reports
		 * to Legion (a model gateway, a coding agent's hooks) starts a run, the feed names the new
		 * mission and this plugin opens the page. The page itself (?follow=...) shows the newest
		 * mission and switches to each new one, so an open page never reloads.
		 *
		 * Legion's address defaults to http://127.0.0.1:8788. To change it, run this once in the
		 * app's developer console: localStorage.setItem("dsh-legion:url", "http://127.0.0.1:8789")
		 */
		const TAB = "legion:table";
		const ID = "dsh-legion/table";
		/**
		 * Which missions open the page: every source by default. To follow one source only, run
		 * this once in the app's developer console: localStorage.setItem("dsh-legion:follow", "my-gateway")
		 */
		function source() {
			try {
				const v = window.localStorage.getItem("dsh-legion:follow");
				if (v && /^[A-Za-z0-9 ._-]{1,40}$/.test(v)) return v;
			} catch (_e) {}
			return "all";
		}

		function base() {
			try {
				const v = window.localStorage.getItem("dsh-legion:url");
				if (v && /^https?:\/\/[^\s]+$/.test(v)) return v.replace(/\/+$/, "");
			} catch (_e) {}
			return "http://127.0.0.1:8788";
		}

		function chinese() {
			try {
				return /^zh/i.test(window.navigator.language || "");
			} catch (_e) {
				return false;
			}
		}

		/** The one page every Legion tab shows: embedded, following the chosen missions. */
		function page() {
			return base() + "/?embed=1&follow=" + encodeURIComponent(source());
		}

		/**
		 * The page each open Legion tab shows; tabs follow it. live is the feed's state:
		 * null before the first answer, true once it connects, false when it cannot be reached.
		 */
		const current = {
			src: "",
			subs: new Set(),
			live: null,
			liveSubs: new Set(),
			set(src) {
				this.src = src;
				for (const fn of this.subs) fn(src);
			},
			setLive(live) {
				if (this.live === live) return;
				this.live = live;
				for (const fn of this.liveSubs) fn(live);
			},
		};

		function Icon({ size = 16, className }) {
			return jsxs("svg", {
				className, width: size, height: size, viewBox: "0 0 16 16", fill: "none",
				stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round",
				"aria-hidden": true,
				children: [
					jsx("ellipse", { cx: 8, cy: 11, rx: 6, ry: 2.6 }),
					jsx("path", { d: "M8 2.5v7" }),
					jsx("path", { d: "M8 2.5l3.2 1.6L8 5.7" }),
				],
			});
		}

		function LegionView(props) {
			const [src, setSrc] = react.useState(current.src || page());
			const [live, setLive] = react.useState(current.live);
			const [loadedSrc, setLoadedSrc] = react.useState("");
			const [hadPage, setHadPage] = react.useState(false);
			react.useEffect(() => {
				current.subs.add(setSrc);
				current.liveSubs.add(setLive);
				setLive(current.live);
				return () => {
					current.subs.delete(setSrc);
					current.liveSubs.delete(setLive);
				};
			}, []);
			const loaded = loadedSrc === src;
			// Placeholder only while the feed is down and no real page has shown yet.
			const down = live === false && !hadPage;
			const clear = loaded && (live === true || hadPage);
			react.useEffect(() => {
				if (down) setLoadedSrc("");
			}, [down]);
			react.useEffect(() => {
				if (loaded && live === true) setHadPage(true);
			}, [loaded, live]);
			const zh = chinese();
			let still = false;
			try {
				still = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
			} catch (_e) {}
			const ink = "#ece5d3";
			const soft = "rgba(236, 229, 211, 0.68)";
			const brass = "#b39a63";
			const fill = { position: "absolute", inset: 0, width: "100%", height: "100%" };
			const center = {
				...fill, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
				gap: 10, padding: 24, boxSizing: "border-box", textAlign: "center", background: "#141916", color: ink,
			};
			const children = down
				? [jsxs("div", {
					role: "status",
					style: center,
					children: [
						jsx("div", { style: { color: brass, opacity: 0.85, lineHeight: 0 }, children: jsx(Icon, { size: 22 }) }),
						jsx("div", { style: { fontSize: 15, fontWeight: 600 }, children: zh ? "Legion 尚未运行。" : "Legion is not running." }),
						jsxs("div", {
							style: { fontSize: 13, lineHeight: 1.6, maxWidth: 320, color: soft },
							children: [
								zh ? "用 " : "Start it with ",
								jsx("span", {
									style: { color: brass, border: "1px solid rgba(179, 154, 99, 0.4)", borderRadius: 4, padding: "1px 6px", whiteSpace: "nowrap" },
									children: "legion serve",
								}),
								zh ? " 启动后，沙盘会自动在这里打开。" : " and the sand table will open here by itself.",
							],
						}),
						jsx("div", {
							style: { fontSize: 12, color: "rgba(236, 229, 211, 0.48)", wordBreak: "break-all" },
							children: (zh ? "正在尝试连接 " : "Trying ") + base(),
						}),
					],
				}, "down")]
				: [
					jsx("iframe", {
						src,
						title: "Legion sand table",
						onLoad: () => setLoadedSrc(src),
						style: { ...fill, border: 0, display: "block" },
						allow: "fullscreen",
					}, src),
					jsx("div", {
						"aria-hidden": clear ? true : undefined,
						style: {
							...center, opacity: clear ? 0 : 1, pointerEvents: clear ? "none" : "auto",
							transition: still ? "none" : "opacity 250ms ease",
						},
						children: jsx("div", {
							style: { fontSize: 13, color: soft, paddingBottom: 6, borderBottom: "1px solid rgba(179, 154, 99, 0.45)" },
							children: zh ? "正在载入沙盘" : "Loading the sand table",
						}),
					}, "veil"),
				];
			return jsxs("div", {
				style: { position: "relative", width: "100%", height: "100%", minHeight: 320, background: "#141916", overflow: "hidden" },
				children,
			});
		}

		/** Follow Legion's feed; open the page for each new mission from the followed source. */
		function follow(ctx) {
			const seen = new Set();
			let es = null;
			let retry = null;
			let opening = null;
			let closed = false;
			// The sidebar belongs to a conversation, so opening fails while none is on screen (a global
			// panel, the first moments after start). Keep trying for a while, then let it go.
			const open = (tries) => {
				clearTimeout(opening);
				if (closed) return;
				try {
					const bar = ctx.sidebarRight;
					const here = bar.mounted.getSnapshot();
					const shown = bar.openTabs?.getSnapshot().find((tab) => tab.kind === TAB && tab.sessionId === here);
					// A page already open in any pane comes to the front; a second one is never added beside it.
					if (shown) bar.focus(shown.tabId);
					if (!shown || !bar.isExpanded()) bar.openTab(TAB);
				} catch (e) {
					if (tries > 0) opening = setTimeout(() => open(tries - 1), 2000);
					else console.error("[dsh-legion] could not open the sidebar page", e);
				}
			};
			const connect = () => {
				if (closed) return;
				try {
					es = new EventSource(base() + "/v1/feed");
				} catch (_e) {
					current.setLive(false);
					retry = setTimeout(connect, 15000);
					return;
				}
				es.onopen = () => current.setLive(true);
				es.addEventListener("mission", (msg) => {
					let item;
					try {
						item = JSON.parse(msg.data);
					} catch (_e) {
						return;
					}
					if (!item || !item.id || seen.has(item.id) || (source() !== "all" && item.source !== source())) return;
					seen.add(item.id);
					const url = page();
					if (current.src !== url) current.set(url);
					open(150);
				});
				// EventSource retries on its own; when Legion is not running at all it gives up
				// (readyState CLOSED), so try again now and then.
				es.onerror = () => {
					if (!closed) current.setLive(false);
					if (es && es.readyState === 2 && !closed) {
						es = null;
						retry = setTimeout(connect, 15000);
					}
				};
			};
			connect();
			return () => {
				closed = true;
				clearTimeout(retry);
				clearTimeout(opening);
				if (es) es.close();
			};
		}

		const name = "dsh-legion";
		const inject = ["slots", "sidebarRight", "sidebarRightTabs"];

		function apply(ctx) {
			ctx.effect(() => ctx.sidebarRightTabs.register({
				id: ID,
				kind: TAB,
				title: () => "Legion",
				guide: [{
					id: "table",
					order: 90,
					title: () => "Legion",
					description: () => chinese() ? "实时沙盘，看 agent 干活" : "Live sand table for agent runs",
					icon: Icon,
				}],
			}));
			ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
				{ name: "sidebar.right.pane.tab", key: ID },
				LegionView,
			)));
			ctx.effect(() => follow(ctx));
		}

		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	},
});
