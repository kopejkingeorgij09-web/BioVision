; Build on macOS with NSIS 3 and Python 3 (used only to enumerate the input during packaging).
; makensis -DAPP_DIR=/absolute/stage -DOUT_FILE=/absolute/setup.exe -DAPP_VERSION=1.1.2 installer.nsi
Unicode True
RequestExecutionLevel user
ManifestDPIAware true
!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh
!ifndef APP_DIR
 !error "Pass -DAPP_DIR=/absolute/path/to/PolyaStudent"
!endif
!ifndef OUT_FILE
 !error "Pass -DOUT_FILE=/absolute/path/to/setup.exe"
!endif
!ifndef APP_VERSION
 !define APP_VERSION "1.1.2"
!endif
!define PRODUCT "Поля · Ученик"
!define ROOT "$LOCALAPPDATA\Programs\PolyaStudent"
!define PROG "Software\Classes\PolyaStudent.Course"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\PolyaStudent"
!define OWN "Software\PolyaStudent\Installer\OwnedFiles"
!define OPEN '"$INSTDIR\PolyaStudent.exe" "%1"'
!define LINK "$SMPROGRAMS\Поля · Ученик.lnk"
Name "${PRODUCT}"
BrandingText "Polya Student"
OutFile "${OUT_FILE}"
InstallDir "${ROOT}"
SetCompressor /SOLID lzma
SetCompressorDictSize 32
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=1049 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=1049 "CompanyName" "Polya"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка приложения Поля · Ученик"
VIAddVersionKey /LANG=1049 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1049 "LegalCopyright" "Polya"
!if /FileExists "${__FILEDIR__}/PolyaStudent.ico"
 !define MUI_ICON "${__FILEDIR__}/PolyaStudent.ico"
 !define MUI_UNICON "${__FILEDIR__}/PolyaStudent.ico"
!endif
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\PolyaStudent.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть Поля · Ученик"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

; Compile a list of concrete owned paths. The uninstaller never enumerates user directories.
!tempfile Generated
!system `python3 -c "import sys; s=open(sys.argv[1],encoding='utf-8').read(); exec(s.split(chr(10)+'; BEGIN MANIFEST'+chr(10),1)[1].split(chr(10)+'; END MANIFEST',1)[0])" "${__FILE__}" "${APP_DIR}" "${Generated}"` = 0
!include "${Generated}"
!delfile "${Generated}"
Var ItemPath
Var ItemKey
Var Hash
Var Upgrade
Var Trouble

!macro Checks Prefix
Function ${Prefix}LockSetup
 System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\PolyaStudent.PerUserInstaller") p.r0 ?e'
 Pop $1
 StrCmp $0 0 busy
 StrCmp $1 183 busy done
 busy:
 StrCpy $Trouble "Установка или удаление уже выполняется в этом сеансе Windows."
 Call ${Prefix}Fail
 done:
FunctionEnd

Function ${Prefix}CheckAppClosed
 IfFileExists "$INSTDIR\PolyaStudent.exe" 0 done
 System::Call 'kernel32::CreateFileW(w "$INSTDIR\PolyaStudent.exe", i 0x10000, i 0, p 0, i 3, i 0, p 0) p.r0'
 StrCmp $0 -1 busy
 System::Call 'kernel32::CloseHandle(p r0)'
 Goto done
 busy:
 StrCpy $Trouble "Закройте Поля · Ученик во всех окнах Windows, затем повторите."
 Call ${Prefix}Fail
 done:
FunctionEnd

Function ${Prefix}Fingerprint
 ; The system file hash is only used to recognize the exact file we installed on this device.
 StrCpy $Hash ""
 System::Call '*(i 20, i 0, i 0, i 0, i 0) p.r1'
 StrCmp $1 0 fin
 System::Call 'msi::MsiGetFileHashW(w "$ItemPath", i 0, p r1) i.r0'
 StrCmp $0 0 0 release
 System::Call '*$1(i, i.r2, i.r3, i.r4, i.r5)'
 StrCpy $Hash "$2:$3:$4:$5"
 release:
 System::Free $1
 fin:
FunctionEnd

Function ${Prefix}Fail
 DetailPrint "$Trouble"
 MessageBox MB_OK|MB_ICONSTOP "$Trouble" /SD IDOK
 SetErrorLevel 1
 Abort
FunctionEnd

Function ${Prefix}SafeDirectory
 System::Call 'kernel32::GetFileAttributesW(w "$ItemPath") i.r0'
 StrCmp $0 -1 done
 IntOp $1 $0 & 0x410
 IntCmp $1 0x10 done
 StrCpy $Trouble "Каталог заменён файлом или ссылкой. Сохраните его отдельно: $ItemPath"
 Call ${Prefix}Fail
 done:
FunctionEnd

Function ${Prefix}MatchFile
 ; Hash is empty for an unrecognized file, a reparse point, or an inaccessible path.
 StrCpy $Hash ""
 System::Call 'kernel32::GetFileAttributesW(w "$ItemPath") i.r0'
 StrCmp $0 -1 done
 IntOp $1 $0 & 0x410
 StrCmp $1 0 0 done
 ReadRegStr $6 HKCU "${OWN}" "$ItemKey"
 StrCmp $6 "" done
 Call ${Prefix}Fingerprint
 StrCmp $Hash $6 done
 StrCpy $Hash ""
 done:
FunctionEnd
!macroend
!insertmacro Checks ""
!insertmacro Checks "un."

Function Preflight
 System::Call 'kernel32::GetFileAttributesW(w "$ItemPath") i.r0'
 StrCmp $0 -1 done
 Call MatchFile
 StrCmp $Hash "" 0 done
 StrCpy $Trouble "В месте установки уже есть посторонний или изменённый файл. Сохраните его отдельно: $ItemPath"
 Call Fail
 done:
FunctionEnd

Function RecordFile
 Call Fingerprint
 StrCmp $Hash "" fail
 ClearErrors
 WriteRegStr HKCU "${OWN}" "$ItemKey" "$Hash"
 IfErrors fail done
 fail:
 StrCpy $Trouble "Не удалось зарегистрировать установленный файл: $ItemPath"
 Call Fail
 done:
FunctionEnd

Function WaitForPreviousApp
 ; In-app updates keep the existing process alive until the verified installer starts.
 ${GetParameters} $0
 ClearErrors
 ${GetOptions} $0 "/UPDATEPID=" $1
 IfErrors done
 IntCmpU $1 0 done done wait
 wait:
 System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i r1) p.r2'
 StrCmp $2 0 done
 System::Call 'kernel32::WaitForSingleObject(p r2, i 30000) i.r0'
 System::Call 'kernel32::CloseHandle(p r2)'
 StrCmp $0 0 done
 StrCpy $Trouble "Не удалось дождаться закрытия «Полей». Закройте приложение и повторите установку."
 Call Fail
 done:
FunctionEnd

Function un.RemoveOwnedFile
 Call un.MatchFile
 StrCmp $Hash "" done
 ClearErrors
 Delete "$ItemPath"
 IfErrors fail done
 fail:
 StrCpy $Trouble "Закройте приложение, затем повторите удаление: $ItemPath"
 Call un.Fail
 done:
 DeleteRegValue HKCU "${OWN}" "$ItemKey"
FunctionEnd

Function .onInit
 SetShellVarContext current
 ${IfNot} ${RunningX64}
  StrCpy $Trouble "Этой версии приложения требуется 64-разрядная Windows."
  Call Fail
 ${EndIf}
 SetRegView 64
 StrCpy $INSTDIR "${ROOT}"
 Call LockSetup
 Call WaitForPreviousApp
FunctionEnd

Function un.onInit
 SetShellVarContext current
 SetRegView 64
 StrCmp $INSTDIR "${ROOT}" checked
 StrCpy $Trouble "Удаление разрешено только из каталога установки: ${ROOT}"
 Call un.Fail
 checked:
 ${un.GetParameters} $0
 ClearErrors
 ${un.GetOptions} $0 "/UPGRADE" $1
 IfErrors normal
 StrCpy $Upgrade "1"
 Goto done
 normal:
 Call un.LockSetup
 done:
FunctionEnd

Section "Polya Student"
 SetShellVarContext current
 SetRegView 64
 StrCpy $INSTDIR "${ROOT}"
 StrCpy $ItemPath "$LOCALAPPDATA\Programs"
 Call SafeDirectory
 StrCpy $ItemPath "$INSTDIR"
 Call SafeDirectory
 !insertmacro SafePayloadDirs ""
 Call CheckAppClosed
 ReadRegStr $0 HKCU "${PROG}\shell\open\command" ""
 StrCmp $0 "" registration_ok
 StrCmp $0 '${OPEN}' registration_ok
 StrCpy $Trouble "Регистрация PolyaStudent.Course принадлежит другой программе."
 Call Fail
 registration_ok:
 !insertmacro PreflightPayload
 StrCpy $ItemPath "${LINK}"
 StrCpy $ItemKey "@start-menu"
 Call Preflight
 StrCpy $ItemPath "$INSTDIR\Uninstall.exe"
 StrCpy $ItemKey "@uninstaller"
 Call Preflight
 IfFileExists "$INSTDIR\Uninstall.exe" 0 install
 ; Only the registered, fingerprint-matched uninstaller at the fixed per-user path can run.
 ExecWait '"$INSTDIR\Uninstall.exe" /S /UPGRADE _?=$INSTDIR' $0
 IfErrors failed_old
 StrCmp $0 0 install
 failed_old:
 StrCpy $Trouble "Не удалось завершить предыдущую установку. Закройте приложение и повторите."
 Call Fail
 install:
 SetOutPath "$INSTDIR"
 ClearErrors
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 IfErrors bad_install
 StrCpy $ItemPath "$INSTDIR\Uninstall.exe"
 StrCpy $ItemKey "@uninstaller"
 Call RecordFile
 !insertmacro InstallPayload
 SetOutPath "$INSTDIR"
 StrCpy $ItemPath "${LINK}"
 StrCpy $ItemKey "@start-menu"
 ClearErrors
 CreateShortcut "$ItemPath" "$INSTDIR\PolyaStudent.exe" "" "$INSTDIR\PolyaStudent.exe" 0 SW_SHOWNORMAL "" "${PRODUCT}"
 IfErrors bad_install
 Call RecordFile
 WriteRegStr HKCU "${ARP}" "DisplayName" "${PRODUCT}"
 WriteRegStr HKCU "${ARP}" "DisplayVersion" "${APP_VERSION}"
 WriteRegStr HKCU "${ARP}" "Publisher" "Polya"
 WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
 WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\PolyaStudent.exe,0"
 WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
 WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
 WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
 WriteRegDWORD HKCU "${ARP}" "NoModify" 1
 WriteRegStr HKCU "${PROG}" "" "Курс Поля"
 WriteRegStr HKCU "${PROG}\DefaultIcon" "" '"$INSTDIR\PolyaStudent.exe",0'
 WriteRegStr HKCU "${PROG}\shell\open\command" "" '${OPEN}'
 WriteRegStr HKCU "Software\Classes\.polya\OpenWithProgids" "PolyaStudent.Course" ""
 System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
 SetErrorLevel 0
 Goto done
 bad_install:
 StrCpy $Trouble "Не удалось установить файлы программы. Закройте приложение и повторите установку."
 Call Fail
 done:
SectionEnd

Section "Uninstall"
 SetShellVarContext current
 SetRegView 64
 StrCpy $ItemPath "$LOCALAPPDATA\Programs"
 Call un.SafeDirectory
 StrCpy $ItemPath "$INSTDIR"
 Call un.SafeDirectory
 !insertmacro SafePayloadDirs "un."
 Call un.CheckAppClosed
 !insertmacro RemovePayload
 StrCpy $ItemPath "${LINK}"
 StrCpy $ItemKey "@start-menu"
 Call un.RemoveOwnedFile
 StrCmp $Upgrade "1" done
 ReadRegStr $0 HKCU "${PROG}\shell\open\command" ""
 StrCmp $0 '${OPEN}' 0 registry_done
 DeleteRegValue HKCU "Software\Classes\.polya\OpenWithProgids" "PolyaStudent.Course"
 DeleteRegKey /ifempty HKCU "Software\Classes\.polya\OpenWithProgids"
 DeleteRegKey /ifempty HKCU "Software\Classes\.polya"
 DeleteRegValue HKCU "${PROG}\shell\open\command" ""
 DeleteRegKey /ifempty HKCU "${PROG}\shell\open\command"
 DeleteRegKey /ifempty HKCU "${PROG}\shell\open"
 DeleteRegKey /ifempty HKCU "${PROG}\shell"
 DeleteRegValue HKCU "${PROG}\DefaultIcon" ""
 DeleteRegKey /ifempty HKCU "${PROG}\DefaultIcon"
 DeleteRegValue HKCU "${PROG}" ""
 DeleteRegKey /ifempty HKCU "${PROG}"
 registry_done:
 ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
 StrCmp $0 "$INSTDIR" 0 +2
 DeleteRegKey HKCU "${ARP}"
 StrCpy $ItemPath "$INSTDIR\Uninstall.exe"
 StrCpy $ItemKey "@uninstaller"
 Call un.RemoveOwnedFile
 DeleteRegKey /ifempty HKCU "${OWN}"
 DeleteRegKey /ifempty HKCU "Software\PolyaStudent\Installer"
 DeleteRegKey /ifempty HKCU "Software\PolyaStudent"
 RMDir "$INSTDIR"
 System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
 done:
 SetErrorLevel 0
SectionEnd

!if 0
; BEGIN MANIFEST
from pathlib import Path
import re
root = Path(sys.argv[2]).resolve(strict=True)
files, dirs, seen = [], [], set()
if not (root / 'PolyaStudent.exe').is_file(): raise SystemExit('Missing PolyaStudent.exe')
for p in sorted(root.rglob('*')):
    rel = p.relative_to(root)
    key = str(rel).casefold()
    if key in seen or key in ('uninstall.exe','@start-menu','@uninstaller'): raise SystemExit('Conflicting Windows path: ' + str(rel))
    seen.add(key)
    if p.is_symlink() or any(re.search(r'[<>:"/\\|?*\x00-\x1f]', s) or s.endswith((' ', '.')) or re.fullmatch(r'(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', s) for s in rel.parts): raise SystemExit('Unsafe Windows path: '+str(rel))
    if p.is_dir(): dirs.append(rel)
    elif p.is_file(): files.append(rel)
    else: raise SystemExit('Unsupported file type: '+str(rel))
def esc(s): return str(s).replace('$','$$')
def win(p): return esc(str(p).replace('/',chr(92)))
lines = []
def macro(name, body): lines.extend(['!macro '+name, *body, '!macroend'])
macro('SafePayloadDirs prefix', [line for p in dirs for line in ['StrCpy $ItemPath "$INSTDIR'+chr(92)+win(p)+'"', 'Call ${prefix}SafeDirectory']])
def select(p): return ['StrCpy $ItemPath "$INSTDIR'+chr(92)+win(p)+'"', 'StrCpy $ItemKey "'+win(p)+'"']
macro('PreflightPayload', [line for p in files for line in [*select(p),'Call Preflight']])
install = []
current = None
for p in files:
    if p.parent != current:
        current = p.parent
        target = '$INSTDIR' if current == Path('.') else '$INSTDIR'+chr(92)+win(current)
        install.append('SetOutPath "'+target+'"')
    install.extend(['File "'+esc((root/p).as_posix())+'"',*select(p),'Call RecordFile'])
for p in dirs:
    if not any((root/p).iterdir()): install.append('CreateDirectory "$INSTDIR'+chr(92)+win(p)+'"')
macro('InstallPayload', install)
macro('RemovePayload', [line for p in files for line in [*select(p),'Call un.RemoveOwnedFile']] + ['RMDir "$INSTDIR'+chr(92)+win(p)+'"' for p in reversed(dirs)])
Path(sys.argv[3]).write_text('\n'.join(lines)+'\n', encoding='utf-8')
; END MANIFEST
!endif
