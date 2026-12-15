; Inno Setup script for the standalone OC Bot program.
;
; Build the payload first:  powershell -ExecutionPolicy Bypass -File scripts\package.ps1
; Then:                     iscc packaging\ocbot.iss
;
; Installs per user (no elevation) so the app can keep its own data in %APPDATA%\OCBot
; and start its engine without admin rights.

#define MyAppName "OC Bot"
#define MyAppVersion "0.1.0"
#define MyAppPublisher "OC Bot"
#define MyAppExeName "OCBot.exe"

; Two payloads: the full one carries the opencode CLI and needs nothing installed; the
; slim one is ~4x smaller and uses a CLI that is already on the machine.
;   iscc packaging\ocbot.iss              full
;   iscc /DSlim=1 packaging\ocbot.iss     slim
#ifdef Slim
  #define PayloadDir "..\dist\OCBot-slim"
  #define OutputName "OCBot-Standalone-Setup-" + MyAppVersion
#else
  #define PayloadDir "..\dist\OCBot"
  #define OutputName "OCBot-Setup-" + MyAppVersion
#endif

[Setup]
AppId={{7E1C6A2B-8E4F-4F4B-9E0C-2A7B5D1F3C90}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\OCBot
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
OutputDir=..\dist
OutputBaseFilename={#OutputName}
SetupIconFile=..\packaging\ocbot.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName}
; The engine is a detached process, so a plain close check cannot see it.
; Stopping it is handled by the uninstall hook below.
CloseApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; The engine holds its own exe open while it runs. Find it by the port it owns, so a
; Rune-plugin engine on 47831 is left alone.
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Get-NetTCPConnection -LocalPort 17832 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object {{ Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }}"""; Flags: runhidden waituntilterminated; RunOnceId: "StopEngine"

[UninstallDelete]
; Engine data lives outside {app}; remove only the launcher log, keep user data by default.
Type: files; Name: "{app}\launcher.log"