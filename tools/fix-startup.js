/* 生成 UTF-16LE BOM + CRLF 的开机启动脚本，避免 WSH 按 ANSI 解析 UTF-8 中文出错 */
const fs = require('fs');
const path = require('path');

const lines = [
  'Option Explicit',
  "' AiMate auto-start: focus running window, otherwise launch the desktop client.",
  'Dim sh, exe, fso',
  'Set sh = CreateObject("WScript.Shell")',
  'exe = "C:\\Users\\14200\\Desktop\\AiMate.exe"',
  '',
  'If Not sh.AppActivate("AiMate") Then',
  '  Set fso = CreateObject("Scripting.FileSystemObject")',
  '  If fso.FileExists(exe) Then sh.Run """" & exe & """", 1, False',
  'End If',
  '',
];

const body = lines.join('\r\n');
const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]);

const targets = [
  path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'StudyMate.vbs'),
  path.join(__dirname, '..', '..', 'AiMate-startup.vbs'),
];

for (const t of targets) {
  fs.mkdirSync(path.dirname(t), { recursive: true });
  fs.writeFileSync(t, buf);
  console.log('written:', t, buf.length, 'bytes');
}
