// Start with Windows: a shortcut in the user's Startup folder. No admin rights, and the
// same mechanism Windows itself documents, so the user can see and delete it.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const shortcutPath = () => {
  const appdata = process.env.APPDATA ?? ''
  return join(appdata, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'OC Bot.lnk')
}

const launcherPath = () => {
  // The engine sits beside the launcher in a packaged install.
  const exe = process.execPath
  if (!exe) return undefined
  const beside = join(dirname(exe), 'OCBot.exe')
  return existsSync(beside) ? beside : undefined
}

export function createAutostart({ log }) {
  const run = (script) => new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, (error, stdout) => {
      resolve({ ok: error === null, out: String(stdout ?? '').trim(), error: error?.message })
    })
  })

  return {
    status() {
      const target = launcherPath()
      return {
        enabled: existsSync(shortcutPath()),
        shortcut: shortcutPath(),
        launcher: target ?? '',
        available: target !== undefined,
      }
    },

    async set(enabled) {
      const target = launcherPath()
      if (target === undefined) return { done: false, error: 'The launcher is not beside the engine' }
      const lnk = shortcutPath()
      if (!enabled) {
        const result = await run(`if (Test-Path -LiteralPath '${lnk}') { Remove-Item -LiteralPath '${lnk}' -Force }`)
        log('info', 'autostart removed', { ok: result.ok })
        return { done: result.ok, enabled: false }
      }
      const dir = dirname(target)
      const script = [
        '$w = New-Object -ComObject WScript.Shell',
        `$s = $w.CreateShortcut('${lnk}')`,
        `$s.TargetPath = '${target}'`,
        `$s.WorkingDirectory = '${dir}'`,
        '$s.Description = "OC Bot"',
        '$s.Save()',
      ].join('; ')
      const result = await run(script)
      log('info', 'autostart set', { ok: result.ok })
      return { done: result.ok, enabled: existsSync(lnk), ...(result.ok ? {} : { error: result.error }) }
    },
  }
}