// Window half: OC Bot's UI in a Rune panel, plus a standalone Edge app window.
//
// The UI is DS Bot's web build served by the engine at 127.0.0.1:<port>. The panel runs
// it in a plugin-owned `Embeds` surface (isolated cookies/history). The standalone window
// is the system browser in app mode: Rune's auxiliary window reported 0x0 for its first
// frames and squeezed the embed, and an Edge app window has none of that sizing problem.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULT_PORT = 17831;
const PANEL = "main";

module.exports = plugin.defineWindow((ctx) => {
    const Embeds = ctx.GetService("Embeds");
    const Layout = ctx.GetService("Layout");
    const Sessions = ctx.GetService("Sessions");
    const Http = ctx.GetService("Http");
    const App = ctx.GetService("App");

    const options = App.PluginOptions ? App.PluginOptions() : {};
    const port = Number(options.port) || DEFAULT_PORT;
    const token = String(options.token || "");
    const base = `http://127.0.0.1:${port}`;
    const entry = token ? `${base}/?token=${encodeURIComponent(token)}` : `${base}/`;

    const changed = ctx.CreateSignal();
    const state = { embed: null, error: null, opening: false };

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

    // Standalone window: Edge (or Chrome) in app mode, no address bar. `start` resolves
    // the browser through Windows' App Paths, so no install path is hard-coded.
    async function openWindow() {
        await syncWorkspace();
        const url = token ? `${base}/?token=${encodeURIComponent(token)}` : base + "/";
        // Resolve it here, not at setup: a missing service must not abort the whole half.
        const Process = ctx.GetService("Process");
        Process.Spawn({
            program: "cmd.exe",
            args: ["/c", "start", "", "msedge", "--app=" + url, "--window-size=1280,840"],
            stderrFile: true,
        });
    }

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

    ctx.AddCommand({
        id: "open-window",
        title: "OC Bot window",
        description: "Show OC Bot in a standalone window",
        group: "View",
        order: 901,
        bind: "mod+shift+j",
        run: () => {
            task.spawn(openWindow);
        },
    });
});