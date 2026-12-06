/**
 * 通用开机自启开关（Windows）。
 *
 *   node tools/set-startup.js on     启用
 *   node tools/set-startup.js off    关闭
 *
 * 脚本本体保持纯 ASCII + UTF-16LE BOM + CRLF，避免 Windows Script Host
 * 在不同代码页下把中文注释当成代码解析。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const EXE = process.env.AIMATE_EXE
  || path.join(LOCALAPPDATA, 'Programs', 'AiMate', 'AiMate.exe');
const STARTUP = path.join(
  APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'AiMate.vbs'
);

function vbsBody(exe) {
  return [
    'Option Explicit',
    "' AiMate auto-start: focus the running window, otherwise launch the installed client.",
    'Dim sh, fso, exe',
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `exe = "${exe}"`,
    '',
    'If Not sh.AppActivate("AiMate") Then',
    '  If fso.FileExists(exe) Then sh.Run """" & exe & """", 1, False',
    'End If',
    '',
  ].join('\r\n');
}

function enable(exe = EXE) {
  fs.mkdirSync(path.dirname(STARTUP), { recursive: true });
  const body = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(vbsBody(exe), 'utf16le'),
  ]);
  fs.writeFileSync(STARTUP, body);
  console.log('startup enabled ->', STARTUP);
  return STARTUP;
}

function disable() {
  if (fs.existsSync(STARTUP)) fs.unlinkSync(STARTUP);
  console.log('startup disabled <-', STARTUP);
}

if (require.main === module) {
  const arg = String(process.argv[2] || '').toLowerCase();
  if (arg === 'on') enable();
  else if (arg === 'off') disable();
  else {
    console.log('Usage: node tools/set-startup.js on|off');
    process.exit(1);
  }
}

module.exports = { enable, disable, STARTUP, EXE };
