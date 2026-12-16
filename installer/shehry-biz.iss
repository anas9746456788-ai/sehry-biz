; Shehry Biz ERP - Windows 64-bit Production Installer (Inno Setup 6)
; Bundles Node.js 22 LTS, PostgreSQL (Port 5439), WinSW, Cloudflared, and VC++ Redistributable fallback.

#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif

#ifndef StageDir
  #define StageDir ".stage"
#endif

#define MyAppName "Shehry Biz ERP"
#define MyAppPublisher "Shehry Biz"
#define MyAppURL "http://localhost:3000"
#define MyDataDir "C:\ProgramData\ShehryBiz"

[Setup]
AppId={{B48C2E6A-6E1A-4D79-A6A5-9F3F2B8A61C9}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppSupportURL={#MyAppURL}
DefaultDirName={autopf}\ShehryBiz
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=output
OutputBaseFilename=ShehryBiz-Setup-{#MyAppVersion}
SetupIconFile={#StageDir}\app-icon.ico
UninstallDisplayIcon={app}\app-icon.ico
UninstallDisplayName={#MyAppName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "nightlybackup"; Description: "Register daily 2:00 AM verified local backup task"; GroupDescription: "Maintenance"

[Files]
Source: "{#StageDir}\app-icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\tools\*"; DestDir: "{app}\tools"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\runtime\*"; DestDir: "{app}\runtime"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\services\*"; DestDir: "{app}\services"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Open {#MyAppName}"; Filename: "http://localhost:3000"; IconFilename: "{app}\app-icon.ico"
Name: "{group}\Service Status"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\manage-services.ps1"" -Action status -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"" -PauseOnExit"; IconFilename: "{app}\app-icon.ico"
Name: "{group}\Configure Cloudflare Tunnel"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\configure-tunnel.ps1"" -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"""; IconFilename: "{app}\app-icon.ico"
Name: "{group}\Run Backup Now"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\backup-now.ps1"" -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"""; IconFilename: "{app}\app-icon.ico"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "http://localhost:3000"; IconFilename: "{app}\app-icon.ico"; Tasks: desktopicon

[Run]
; 1. Optional VC++ Redistributable fallback: runs silently ONLY if vcruntime140.dll / vcruntime140_1.dll is missing
Filename: "{app}\runtime\vcredist\vc_redist.x64.exe"; Parameters: "/install /quiet /norestart"; StatusMsg: "Installing Microsoft Visual C++ Runtime..."; Flags: runhidden waituntilterminated; Check: NeedsVcRedist

; 2. Post-install / upgrade setup: ACLs, PostgreSQL (port 5439, NetworkService), migrations, seed, admin bootstrap, WinSW services
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\scripts\post-install.ps1"" -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"" -AppPort 3000 -PgPort 5439{code:GetBootstrapArg}"; StatusMsg: "Configuring database, migrations, and Windows services..."; Flags: runhidden waituntilterminated

; 3. Optional daily verified local backup scheduled task
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\scripts\register-backup-task.ps1"" -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"""; StatusMsg: "Registering nightly local backup task..."; Flags: runhidden waituntilterminated; Tasks: nightlybackup

; 4. Launch app in default browser on interactive finish
Filename: "http://localhost:3000/login"; Description: "Open {#MyAppName} in your browser"; Flags: shellexec postinstall skipifsilent nowait

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\scripts\pre-uninstall.ps1"" -InstallDir ""{app}"" -DataDir ""{#MyDataDir}"""; Flags: runhidden waituntilterminated; RunOnceId: "ShehryBizPreUninstall"

[Code]
var
  AdminPage: TInputQueryWizardPage;
  BootstrapJsonPath: String;
  IsFreshInstall: Boolean;

function NeedsVcRedist(): Boolean;
begin
  Result := (not FileExists(ExpandConstant('{sys}\vcruntime140.dll'))) or
            (not FileExists(ExpandConstant('{sys}\vcruntime140_1.dll')));
end;

function JsonEscape(const S: String): String;
var
  I, Code: Integer;
  C: Char;
begin
  Result := '';
  for I := 1 to Length(S) do
  begin
    C := S[I];
    Code := Ord(C);
    case Code of
      92: Result := Result + '\\';
      34: Result := Result + '\"';
      13: Result := Result + '\r';
      10: Result := Result + '\n';
      9:  Result := Result + '\t';
    else
      if Code > 127 then
        Result := Result + Format('\u%.4x', [Code])
      else
        Result := Result + C;
    end;
  end;
end;

procedure InitializeWizard();
begin
  IsFreshInstall := not FileExists('{#MyDataDir}\.env');
  BootstrapJsonPath := '';

  if IsFreshInstall then
  begin
    AdminPage := CreateInputQueryPage(
      wpSelectTasks,
      'Initial Administrator Account',
      'Create the first Full Access Administrator for Shehry Biz ERP.',
      'This account is created once during initial setup. Password must be at least 14 characters (maximum 72 characters).'
    );
    AdminPage.Add('Admin Username:', False);
    AdminPage.Add('Full Name:', False);
    AdminPage.Add('Password (min 14 characters):', True);
    AdminPage.Add('Confirm Password:', True);

    AdminPage.Values[0] := 'admin';
    AdminPage.Values[1] := 'System Administrator';
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  UserVal, NameVal, PassVal, ConfirmVal: String;
begin
  Result := True;
  if IsFreshInstall and (AdminPage <> nil) and (CurPageID = AdminPage.ID) then
  begin
    UserVal := Trim(AdminPage.Values[0]);
    NameVal := Trim(AdminPage.Values[1]);
    PassVal := AdminPage.Values[2];
    ConfirmVal := AdminPage.Values[3];

    if (UserVal = '') or (Length(UserVal) > 100) then
    begin
      MsgBox('Enter an administrator username (1-100 characters).', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if (NameVal = '') or (Length(NameVal) > 150) then
    begin
      MsgBox('Enter the administrator full name (1-150 characters).', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if (Length(PassVal) < 14) or (Length(PassVal) > 72) then
    begin
      MsgBox('Administrator password must be between 14 and 72 characters.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if PassVal <> ConfirmVal then
    begin
      MsgBox('Password and Confirm Password do not match.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  StopCmd: String;
begin
  Result := '';
  // On upgrades, stop running services and detach the uploads directory junction BEFORE copying files
  // so locked binaries (node.exe, postgres.exe, cloudflared.exe, winsw.exe) can be cleanly replaced
  // without ever touching persistent data under C:\ProgramData\ShehryBiz.
  StopCmd :=
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' +
    'foreach ($n in @(''ShehryBiz-Tunnel'',''ShehryBiz-App'',''ShehryBiz-DB'')) { ' +
      '$s = Get-Service -Name $n -ErrorAction SilentlyContinue; ' +
      'if ($s -and $s.Status -ne ''Stopped'') { ' +
        'Stop-Service -Name $n -Force -ErrorAction SilentlyContinue; ' +
        '$deadline = (Get-Date).AddSeconds(45); ' +
        'while ((Get-Date) -lt $deadline) { $s.Refresh(); if ($s.Status -eq ''Stopped'') { break }; Start-Sleep -Milliseconds 500 } ' +
      '} ' +
    '}; ' +
    '$j = ''' + ExpandConstant('{app}\app\storage\uploads') + '''; ' +
    'if (Test-Path -LiteralPath $j) { ' +
      '$it = Get-Item -LiteralPath $j -Force -ErrorAction SilentlyContinue; ' +
      'if ($it -and (($it.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) { ' +
        '[System.IO.Directory]::Delete($j, $false) ' +
      '} ' +
    '}"';

  Exec(
    ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    StopCmd,
    '',
    SW_HIDE,
    ewWaitUntilTerminated,
    ResultCode
  );
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  JsonContent: String;
  ResultCode: Integer;
begin
  if (CurStep = ssInstall) and IsFreshInstall and (not WizardSilent) and (AdminPage <> nil) then
  begin
    ForceDirectories('{#MyDataDir}');
    BootstrapJsonPath := '{#MyDataDir}\.bootstrap-init.json';
    JsonContent :=
      '{"username":"' + JsonEscape(Trim(AdminPage.Values[0])) + '",' +
      '"fullName":"' + JsonEscape(Trim(AdminPage.Values[1])) + '",' +
      '"password":"' + JsonEscape(AdminPage.Values[2]) + '"}';
    SaveStringToFile(BootstrapJsonPath, JsonContent, False);
    // Lock temporary bootstrap file strictly to SYSTEM and Administrators before post-install reads & deletes it
    Exec(
      ExpandConstant('{sys}\icacls.exe'),
      '"' + BootstrapJsonPath + '" /inheritance:r /grant:r "*S-1-5-18:F" /grant:r "*S-1-5-32-544:F"',
      '',
      SW_HIDE,
      ewWaitUntilTerminated,
      ResultCode
    );
  end;

  if (CurStep = ssDone) and (BootstrapJsonPath <> '') and FileExists(BootstrapJsonPath) then
  begin
    DeleteFile(BootstrapJsonPath);
  end;
end;

function GetBootstrapArg(Param: String): String;
begin
  if (BootstrapJsonPath <> '') and FileExists(BootstrapJsonPath) then
    Result := ' -BootstrapFile "' + BootstrapJsonPath + '"'
  else
    Result := '';
end;
