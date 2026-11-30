; Inno Setup script for the Windows installer. Built by .github/workflows/device-agent.yml:
;   iscc /DVersion=0.13.0 /DArch=x64 /DSource=path\to\jagentdesk-device-agent.exe /DOutDir=out installer.iss
#ifndef Arch
  #define Arch "x64"
#endif
[Setup]
AppId={{6B1B7D57-5D5B-4C6B-9C2B-7C0E2A1D4F11}
AppName=JAgentDesk Device Agent
AppVersion={#Version}
AppPublisher=JAgentDesk
DefaultDirName={autopf}\JAgentDesk Device Agent
DefaultGroupName=JAgentDesk Device Agent
DisableProgramGroupPage=yes
OutputDir={#OutDir}
OutputBaseFilename=JAgentDesk-Device-Agent-{#Version}-windows-{#Arch}-setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
MinVersion=10.0
#if Arch == "arm64"
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#else
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#endif
UninstallDisplayIcon={app}\jagentdesk-device-agent.exe

[Files]
Source: "{#Source}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\JAgentDesk Device Agent"; Filename: "{app}\jagentdesk-device-agent.exe"; Parameters: "run"

[Run]
; The service starts the agent in the signed-in user's session (session 0 cannot see the desktop).
Filename: "{app}\jagentdesk-device-agent.exe"; Parameters: "install --system"; Flags: runhidden waituntilterminated
Filename: "{app}\jagentdesk-device-agent.exe"; Parameters: "run"; Description: "Start JAgentDesk Device Agent and pair it"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{app}\jagentdesk-device-agent.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"
