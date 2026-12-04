// App half: runs once per process, before any window.
//
// It owns the engine's lifetime. The host kills a process when the half that started it
// goes away, so the engine cannot outlive the app.
//
// Two launch shapes, both from this plugin's options in opencode.json:
//
//   { "enginePath": "C:/Program Files/OCBot/ocbot-engine.exe" }   production binary
//   { "engineEntry": "D:/opencode/apps/engine/src/index.mjs",          dev: run sources
//     "runtime": "bun" }                                               with bun/node
//
// Options come from `App.PluginOptions()` (contract 1.15); on an older host they are empty
// and the defaults below are used.

const plugin = require("@opencode/plugin");

const DEFAULT_PORT = 47831;
const DEFAULT_ENGINE = "ocbot-engine";

module.exports = plugin.defineApp((ctx) => {
    const Process = ctx.GetService("Process");
    const App = ctx.GetService("App");

    const options = App.PluginOptions ? App.PluginOptions() : {};
    const port = Number(options.port) || DEFAULT_PORT;
    const dataDir = App.PluginDataDir ? App.PluginDataDir() : "";

    // Setup probe: one line per step, next to the engine's data, so a throw between
    // contributions is visible without the plugin console. Remove after diagnosis.
    const probePath = (dataDir || ".") + "\\app-probe.log";
    function probe(step) {
        try {
            Process.Spawn({
                program: "cmd.exe",
                args: ["/c", "echo " + step + ">>" + probePath],
                stderrFile: true,
            });
        } catch { /* probing must never fail setup */ }
    }
    probe("entry");

    let engine = null;

    function launch() {
        const env = {
            OCBOT_HOST: "127.0.0.1",
            OCBOT_PORT: String(port),
            OCBOT_TOKEN: String(options.token || ""),
            OCBOT_DATA_DIR: String(options.dataDir || dataDir || ""),
            OCBOT_UI_DIR: String(options.uiDir || ""),
            // Empty means the engine starts and owns its own `opencode serve`.
            OCBOT_OPENCODE_URL: String(options.opencodeUrl || ""),
            OCBOT_OPENCODE_AUTH: String(options.opencodeAuth || ""),
            OCBOT_OPENCODE_BIN: String(options.opencodePath || ""),
        };

        // Dev: run the engine's sources with the configured runtime. Production: a binary.
        const spec = options.engineEntry
            ? {
                  program: String(options.runtime || "bun"),
                  args: [String(options.engineEntry)],
                  // An empty cwd is not a folder; leave it to the host.
                  ...(options.engineCwd ? { cwd: String(options.engineCwd) } : {}),
              }
            : {
                  program: String(options.enginePath || DEFAULT_ENGINE),
                  args: [],
              };

        // stderr goes to a file: the engine's request log must not block on a pipe.
        engine = Process.Spawn({ ...spec, env, stderrFile: true });
    }

    // Restart once if the engine dies while the app is still running. The window half
    // shows its own "not reachable" state; this only keeps the process available.
    function ensure() {
        if (engine !== null && engine.Running()) return;
        launch();
    }

    ensure();
    probe("engine");

    // The standalone window is opened by the app half itself: it is always loaded and it
    // already owns the engine. A short delay lets the engine bind before the page loads.
    // Set "autoWindow": false to keep the window manual.
    if (options.autoWindow !== false) {
        const url = options.token
            ? "http://127.0.0.1:" + port + "/?token=" + encodeURIComponent(String(options.token))
            : "http://127.0.0.1:" + port + "/";
        try {
            Process.Spawn({
                program: "cmd.exe",
                args: ["/c", "ping -n 4 127.0.0.1 >nul & start \"\" msedge --app=" + url + " --window-size=1280,840"],
                stderrFile: true,
            });
            probe("window");
        } catch { /* the menu item can open it later */ }
    }

    // The standalone window lives in the app half: it is always loaded, and it owns
    // Process anyway. A plain app-menu item is easier to reach than a plugin keybind.
    function openWindow() {
        const url = port && options.token
            ? "http://127.0.0.1:" + port + "/?token=" + encodeURIComponent(String(options.token))
            : "http://127.0.0.1:" + port + "/";
        Process.Spawn({
            program: "cmd.exe",
            args: ["/c", "start", "", "msedge", "--app=" + url, "--window-size=1280,840"],
            stderrFile: true,
        });
    }

    probe("menu-before");
    ctx.AddMenubarItem({
        menu: "app",
        id: "open-window",
        label: "OC Bot Window",
        order: 900,
        run: openWindow,
    });
    probe("menu-after");

    // Timers may be missing from the app sandbox: a throw here would skip every later
    // contribution, which is how the menu item went missing while the engine still ran.
    const timer = typeof setInterval === "function" ? setInterval(ensure, 10_000) : null;
    probe(timer === null ? "timer-missing" : "timer");

    // Older hosts may not expose the signal; losing it only costs a clean kill.
    ctx.Disposing?.Connect?.(() => {
        if (timer !== null && typeof clearInterval === "function") clearInterval(timer);
        if (engine !== null && engine.Running()) engine.Kill();
    });
});