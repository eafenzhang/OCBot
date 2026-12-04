// Window half: the OC Bot window itself.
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

    // The auxiliary window hands its content size in points. Size the surface from it:
    // "full" on the render root resolves against a parent the window has not measured
    // yet, and a zero-width embed wraps the page one character per line.
    function body(props) {
        // Reading the signal subscribes this render to state changes.
        changed();

        const measured = Math.floor(props?.width ?? 0);
        const measuredH = Math.floor(props?.height ?? 0);
        const width = measured > 1 ? measured : 1280;
        const height = measuredH > 1 ? measuredH : 840;

        // An explicit numeric root, then "full" inside it: a "full" root has no measured
        // parent at frame 0, and a zero-width embed wraps the page one character per line.
        if (state.embed !== null) {
            return ui.col({ w: width, h: height, grow: 1 }, [
                ui.embed({ embed: state.embed, w: "full", h: "full", minW: 1, minH: 1, radius: 0 }),
            ]);
        }
        const message = state.error ?? (state.opening ? "Opening OC Bot…" : "OC Bot is not running.");
        return ui.col({ w: width, h: height, center: true, gap: 10 }, [
            ui.text(message, { color: "text-weak", center: true }),
            ui.button({
                label: "Try again",
                onPress: () => task.spawn(open),
            }),
        ]);
    }

    ctx.AddWindow({
        id: "main",
        title: "OC Bot",
        width: 1280,
        height: 840,
        minWidth: 960,
        minHeight: 640,
        render: (_view, props) => body(props),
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
                state.error = "This build has no embedded web engine; OC Bot cannot render.";
                return;
            }
            if (state.embed === null) {
                state.embed = await Embeds.CreateAsync({ url: entry, width: 1280, height: 840, title: "OC Bot" });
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
        title: "OC Bot",
        description: "Show the OC Bot team window",
        group: "View",
        order: 900,
        bind: "mod+shift+o",
        run: () => {
            task.spawn(open);
        },
    });
});