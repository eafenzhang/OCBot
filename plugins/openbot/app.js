// App half: runs once per process, before any window.
//
// It owns the engine's lifetime. The host kills a process when the half that started it
// goes away, so the engine cannot outlive the app; `OPENBOT_SUPERVISED=1` additionally
// makes it exit when its stdin closes.
//
// Two launch shapes, both from this plugin's options in opencode.json:
//
//   { "enginePath": "C:/Program Files/OpenBot/openbot-engine.exe" }   production binary
//   { "engineEntry": "D:/opencode/apps/engine/src/index.mjs",          dev: run sources
//     "runtime": "bun" }                                               with bun/node
//
// Options come from `App.PluginOptions()` (contract 1.15); on an older host they are empty
// and the defaults below are used.

const plugin = require("@opencode/plugin");

const DEFAULT_PORT = 47831;
const DEFAULT_ENGINE = "openbot-engine";

module.exports = plugin.defineApp((ctx) => {
    const Process = ctx.GetService("Process");
    const App = ctx.GetService("App");

    const options = App.PluginOptions ? App.PluginOptions() : {};
    const port = Number(options.port) || DEFAULT_PORT;
    const dataDir = App.PluginDataDir ? App.PluginDataDir() : "";

    let engine = null;

    function launch() {
        const env = {
            OPENBOT_HOST: "127.0.0.1",
            OPENBOT_PORT: String(port),
            OPENBOT_TOKEN: String(options.token || ""),
            OPENBOT_DATA_DIR: String(options.dataDir || dataDir || ""),
            OPENBOT_UI_DIR: String(options.uiDir || ""),
            OPENBOT_OPENCODE_URL: String(options.opencodeUrl || "http://127.0.0.1:4096"),
            OPENBOT_OPENCODE_AUTH: String(options.opencodeAuth || ""),
            OPENBOT_SUPERVISED: "1",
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
    const timer = setInterval(ensure, 10_000);

    // Older hosts may not expose the signal; losing it only costs a clean kill.
    ctx.Disposing?.Connect?.(() => {
        clearInterval(timer);
        if (engine !== null && engine.Running()) engine.Kill();
    });
});