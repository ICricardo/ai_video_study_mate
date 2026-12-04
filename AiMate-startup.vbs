Option Explicit
' AiMate 开机启动：如果已经在跑就只切到窗口，否则打开桌面客户端
Dim sh, exe
Set sh = CreateObject("WScript.Shell")
exe = "C:\Users\14200\Desktop\AiMate.exe"

If sh.AppActivate("AiMate") Then WScript.Quit 0

Dim fso
Set fso = CreateObject("Scripting.FileSystemObject")
If fso.FileExists(exe) Then
  sh.Run """" & exe & """", 1, False
End If
