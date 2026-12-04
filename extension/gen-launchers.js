/* 生成三个 VBS 启动器（UTF-16LE + BOM，保证中文不乱码） */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');

function writeVbs(name, body) {
  const content = body.replace(/\r?\n/g, '\r\n');
  const buf = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(content, 'utf16le'),
  ]);
  fs.writeFileSync(path.join(root, name), buf);
  console.log('wrote', name);
}

const START = `' AiMate · 后台服务启动器（无窗口）
Option Explicit
Dim sh, fso, proj, app, nodeExe
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
proj = fso.GetParentFolderName(WScript.ScriptFullName)
app = proj & "\\studymate"

If Not fso.FileExists(app & "\\server\\index.js") Then
  MsgBox "找不到 studymate\\server\\index.js，请把这个脚本放在项目根目录。", 48, "AiMate"
  WScript.Quit 1
End If

If Alive() Then WScript.Quit 0

nodeExe = "C:\\Program Files\\nodejs\\node.exe"
If Not fso.FileExists(nodeExe) Then nodeExe = "node"

sh.CurrentDirectory = app
sh.Run """" & nodeExe & """ """ & app & "\\server\\index.js""", 0, False

Function Alive()
  On Error Resume Next
  Dim h
  Set h = CreateObject("WinHttp.WinHttpRequest.5.1")
  h.Open "GET", "http://localhost:5178/api/health", False
  h.Send
  Alive = (Err.Number = 0 And h.Status = 200)
  On Error GoTo 0
End Function
`;

const ENABLE = `' 把「启动AiMate」放进开机启动项
Option Explicit
Dim sh, fso, proj, startup, lnkPath, vbsPath
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
proj = fso.GetParentFolderName(WScript.ScriptFullName)
vbsPath = proj & "\\启动AiMate.vbs"
startup = sh.SpecialFolders("Startup")
lnkPath = startup & "\\AiMate.lnk"

If Not fso.FileExists(vbsPath) Then
  MsgBox "找不到 启动AiMate.vbs，请把三个 vbs 放在项目根目录。", 48, "AiMate"
  WScript.Quit 1
End If

Dim lnk
Set lnk = sh.CreateShortcut(lnkPath)
lnk.TargetPath = vbsPath
lnk.WorkingDirectory = proj
lnk.Description = "AiMate · 本地学习服务"
lnk.Save

MsgBox "已设为开机自启。" & vbCrLf & vbCrLf & _
       "下次登录 Windows 后，AiMate会在后台静默启动，" & vbCrLf & _
       "打开 Chrome 新标签页就是它。" & vbCrLf & vbCrLf & _
       "想取消：双击「取消开机自启.vbs」。", 64, "AiMate"

' 顺手现在就起一次
sh.Run """" & vbsPath & """", 0, False
`;

const DISABLE = `' 移除开机启动项
Option Explicit
Dim sh, fso, startup, lnkPath
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
startup = sh.SpecialFolders("Startup")
lnkPath = startup & "\\AiMate.lnk"

If fso.FileExists(lnkPath) Then
  fso.DeleteFile lnkPath, True
  MsgBox "已取消开机自启。" & vbCrLf & "后台服务如果还在跑，关掉命令行窗口或重启电脑即可。", 64, "AiMate"
Else
  MsgBox "没有找到开机启动项，可能本来就没设置。", 64, "AiMate"
End If
`;

writeVbs('启动AiMate.vbs', START);
writeVbs('设为开机自启.vbs', ENABLE);
writeVbs('取消开机自启.vbs', DISABLE);
