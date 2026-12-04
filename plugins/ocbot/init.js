// Window half: OC Bot's UI inside a Rune side panel.
//
// The UI is DS Bot's web build, served by the engine at 127.0.0.1:<port>. It runs in an
// `Embeds` surface: an isolated private web context owned by this plugin, which keeps the
// app's own cookies and history out of it. `index.html` loads `/bridge.js` (same origin),
// so `window.dsBotApp` exists before the app module runs; no eval is needed.
//
// A panel, not an auxiliary window: the panel's render gets the pane's real width/height,
// while the auxiliary window reported 0x0 on its first frames and left the embed at a few
// pixels wide. The window can come back once that sizing is understood.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULT_PORT = 47831;
const PANEL = "main";

module.exports = plugin.defineWindow((ctx) => {
    const Embeds = ctx.GetService("Embeds");
    const Layout = ctx.GetService("Layout");
    const Windows = ctx.GetService("Windows");
    const Sessions = ctx.GetService("Sessions");
    const Http = ctx.GetService("Http");
    const App = ctx.GetService("App");

    const options = App.PluginOptions ? App.PluginOptions() : {};
    const port = Number(options.port) || DEFAULT_PORT;
    const token = String(options.token || "");
    const base = `http://127.0.0.1:${port}`;
    const entry = token ? `${base}/?token=${encodeURIComponent(token)}` : `${base}/`;

    const changed = ctx.CreateSignal();
    const state = { embed: null, error: null, opening: false, width: 0, height: 0 };

    function body(props) {
        // Reading the version subscribes this render to the signal's fires.
        changed.Version();

        const width = Math.floor(props?.width ?? 0);
        const height = Math.floor(props?.height ?? 0);

        if (state.embed !== null) {
            return ui.col({ w: width > 1 ? width : "100%", h: height > 1 ? height : "100%", grow: 1 }, [
                ui.embed({ embed: state.embed, w: "100%", h: "100%", radius: 0 }),
            ]);
        }
        const message = state.error ?? (state.opening ? "Opening OC Bot…" : "OC Bot is not running.");
        return ui.col({ w: "100%", h: "100%", center: true, gap: 10 }, [
            ui.text(message, { color: "text-weak", center: true }),
            ui.button({
                label: "Try again",
                onPress: () => task.spawn(open),
            }),
        ]);
    }

    // The auxiliary window reports 0x0 until its first resize, and a 0-wide root squeezes
    // the embed into a one-character column. Show the measured size while waiting and
    // let the open path nudge the window so a real size arrives.
    function windowBody(props) {
        changed.Version();
        const width = Math.floor(props?.width ?? 0);
        const height = Math.floor(props?.height ?? 0);
        state.width = width;
        state.height = height;

        if (state.embed !== null && width > 1 && height > 1) {
            return ui.col({ w: width, h: height }, [
                ui.embed({ embed: state.embed, w: "full", h: "full", radius: 0 }),
            ]);
        }
        const message = state.embed === null
            ? (state.error ?? "Open the window from the command palette once.")
            : `Waiting for the window size (${width}x${height})…`;
        return ui.col({ w: 1280, h: 840, center: true }, [
            ui.text(message, { color: "text-weak", center: true }),
        ]);
    }

    ctx.AddWindow({
        id: "main",
        title: "OC Bot",
        width: 1280,
        height: 840,
        minWidth: 960,
        minHeight: 640,
        render: (_view, props) => windowBody(props),
    });

    ctx.AddPanel({
        id: PANEL,
        title: "OC Bot",
        icon: "globe",
        width: 960,
        launcher: true,
        render: (_view, props) => body(props),
    });

    // The Bot works in the project this window is showing, not in the engine's install
    // folder: tell the engine the routed session's directory before the UI loads.
    async function syncWorkspace() {
        let directory = "";
        try {
            directory = Sessions.Routed()?.directory ?? "";
        } catch {
            return;
        }
        if (directory === "") return;
        try {
            await Http.FetchAsync({
                url: base + "/internal/workspace",
                method: "POST",
                headers: token ? { authorization: "Bearer " + token } : {},
                json: { directory },
                timeout: 10,
            });
        } catch {
            /* the Bot keeps its previous workspace */
        }
    }

    async function openWindow() {
        if (state.opening) return;
        state.opening = true;
        state.error = null;
        changed.Fire();
        try {
            if (!Embeds.Available()) {
                state.error = "This build has no embedded web engine; OC Bot cannot render.";
                return;
            }
            await syncWorkspace();
            if (state.embed === null) {
                state.embed = await Embeds.CreateAsync({ url: entry, width: 1280, height: 840, title: "OC Bot" });
            } else {
                Embeds.Navigate(state.embed, base + "/");
                Embeds.Reload(state.embed);
            }
            Windows.Open("main");
            // A resize makes the auxiliary window report its real size; without it every
            // render keeps the 0x0 the first frame carried.
            task.delay(0.5, () => Windows.Open("main", { width: 1279, height: 839 }));
            task.delay(0.8, () => Windows.Open("main", { width: 1280, height: 840 }));
            task.delay(1.4, () => Windows.SetTitle("main", `OC Bot ${state.width}x${state.height}`));
        } catch (error) {
            state.error = String(error && error.message ? error.message : error);
        } finally {
            state.opening = false;
            changed.Fire();
        }
    }

    async function open() {
        if (state.opening) return;
        state.opening = true;
        state.error = null;
        changed.Fire();

        try {
            if (!Embeds.Available()) {
                state.error = "This build has no embedded web engine; OC Bot cannot render.";
                return;
            }
            await syncWorkspace();
            if (state.embed === null) {
                state.embed = await Embeds.CreateAsync({ url: entry, width: 960, height: 800, title: "OC Bot" });
            } else {
                // A reload keeps the embed's own cookie jar; the token is only needed on create.
                Embeds.Navigate(state.embed, base + "/");
                Embeds.Reload(state.embed);
            }
            Layout.OpenPanel(PANEL);
        } catch (error) {
            state.error = String(error && error.message ? error.message : error);
        } finally {
            state.opening = false;
            changed.Fire();
        }
    }

    ctx.AddCommand({
        id: "open-window",
        title: "OC Bot window",
        description: "Show the OC Bot team in its own window",
        group: "View",
        order: 901,
        bind: "mod+shift+alt+o",
        run: () => {
            task.spawn(openWindow);
        },
    });

    ctx.AddCommand({
        id: "open",
        title: "OC Bot",
        description: "Show the OC Bot team panel",
        group: "View",
        order: 900,
        bind: "mod+shift+o",
        requiresSession: true,
        run: () => {
            task.spawn(open);
        },
    });
});