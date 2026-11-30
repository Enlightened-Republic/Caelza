; Caelza for Windows: per-user installer (no admin). Built in CI by release.yml:
;   ISCC /DAppVersion=0.1.1 /DSourceDir=<staged folder> /DOutDir=<out> caelza.iss
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "stage"
#endif
#ifndef OutDir
  #define OutDir "out"
#endif

[Setup]
AppId={{8D1B6F52-5A4E-4C1B-9E27-CAE10A000001}
AppName=Caelza
AppVersion={#AppVersion}
AppPublisher=Enlightened Republic
AppPublisherURL=https://github.com/Enlightened-Republic/Caelza
DefaultDirName={localappdata}\Caelza
DefaultGroupName=Caelza
PrivilegesRequired=lowest
ChangesEnvironment=yes
OutputDir={#OutDir}
OutputBaseFilename=Caelza-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Caelza
DisableProgramGroupPage=yes
; Update now (the dashboard's upgrade dialog, api_update.rs) runs a newer Caelza-Setup.exe with
;   /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /RELAUNCH=1
; after Caelza has shut itself down. Whatever still holds a file Setup replaces is closed
; (Restart Manager); Setup does not restart it (that would run caelza.exe without
; `daemon`): the [Run] entry for /RELAUNCH=1 starts Caelza the normal way instead.
; Only the files below are replaced: settings and workspaces (~/.caelza), the Mind
; (mind\, node\ under {app}) and caelza-mind.cmd are not Setup's files and stay.
CloseApplications=yes
RestartApplications=no

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "caelza-launch.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Caelza"; Filename: "{app}\caelza-launch.cmd"; WorkingDir: "{app}"; Comment: "Start Caelza and open the dashboard"
Name: "{userdesktop}\Caelza"; Filename: "{app}\caelza-launch.cmd"; WorkingDir: "{app}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Add a Caelza shortcut to the desktop"

[Registry]
Root: HKCU; Subkey: "Environment"; ValueType: expandsz; ValueName: "Path"; ValueData: "{olddata};{app}"; Check: NeedsAddPath(ExpandConstant('{app}'))

[Run]
Filename: "{app}\caelza-launch.cmd"; Description: "Start Caelza now"; Flags: postinstall nowait skipifsilent shellexec
; A silent update from Update now: start Caelza again (no wizard page to tick, so no postinstall).
; /updated: the dashboard tab that asked for the update reloads itself, so no new tab.
Filename: "{app}\caelza-launch.cmd"; Parameters: "/updated"; Flags: nowait shellexec runhidden; Check: RelaunchAfterUpdate

[Code]
// True for a silent install that asked to start Caelza afterwards (/RELAUNCH=1, Update now).
function RelaunchAfterUpdate: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:relaunch|0}') = '1');
end;

function NeedsAddPath(Param: string): boolean;
var
  OrigPath: string;
begin
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Environment', 'Path', OrigPath) then
  begin
    Result := True;
    exit;
  end;
  Result := Pos(';' + Lowercase(Param) + ';', ';' + Lowercase(OrigPath) + ';') = 0;
end;
