// Window half: the Open Bot window itself.
//
// The UI is DS Bot's web build, served by the engine at 127.0.0.1:<port>. It runs in an
// `Embeds` surface: an isolated private web context owned by this plugin, which is what
// keeps the app's own cookies and history out of it. `index.html` loads `/bridge.js`
// (same origin), so `window.dsBotApp` exists before the app module runs; no eval is needed.
//
// Requires contract 1.14 (Embeds + AddWindow) on a build whose embed engine is available.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULT_PORT = 47831;

module.exports = plugin.defineWindow((ctx) => {
    const Embeds = ctx.GetService("Embeds");
    const Windows = ctx.GetService("Windows");
    const App = ctx.GetService("App");

    const options = App.PluginOptions ? App.PluginOptions() : {};
    const port = Number(options.port) || DEFAULT_PORT;
    const token = String(options.token || "");
    const base = `http://127.0.0.1:${port}`;
    const entry = token ? `${base}/?token=${encodeURIComponent(token)}` : `${base}/`;

    const changed = ctx.CreateSignal();
    const state = { embed: null, error: null, opening: false };

    function body() {
        // Reading the signal subscribes this render to state changes.
        changed();

        if (state.embed !== null) {
            return ui.embed({ embed: state.embed, w: "full", h: "full", radius: 0 });
        }
        const message = state.error ?? (state.opening ? "Opening Open Bot…" : "Open Bot is not running.");
        return ui.col({ w: "full", h: "full", center: true, gap: 10 }, [
            ui.text(message, { color: "text-weak", center: true }),
            ui.button({
                label: "Try again",
                onPress: () => task.spawn(open),
            }),
        ]);
    }

    ctx.AddWindow({
        id: "main",
        title: "Open Bot",
        width: 1280,
        height: 840,
        minWidth: 960,
        minHeight: 640,
        render: () => body(),
        onClose: () => {
            // Keep the embed for the next open: it holds the engine's session cookie.
        },
    });

    async function open() {
        if (state.opening) return;
        state.opening = true;
        state.error = null;
        changed.Fire();

        try {
            if (!Embeds.Available()) {
                state.error = "This build has no embedded web engine; Open Bot cannot render.";
                return;
            }
            if (state.embed === null) {
                state.embed = await Embeds.CreateAsync({ url: entry, width: 1280, height: 840, title: "Open Bot" });
            } else {
                // A reload keeps the embed's own cookie jar; the token is only needed on create.
                Embeds.Navigate(state.embed, base + "/");
                Embeds.Reload(state.embed);
            }
            Windows.Open("main");
        } catch (error) {
            state.error = String(error && error.message ? error.message : error);
        } finally {
            state.opening = false;
            changed.Fire();
        }
    }

    ctx.AddCommand({
        id: "open",
        title: "Open Bot",
        description: "Show the Open Bot team window",
        group: "View",
        order: 900,
        bind: "mod+shift+o",
        run: () => {
            task.spawn(open);
        },
    });
});