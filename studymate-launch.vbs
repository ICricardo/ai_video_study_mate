' AiMate desktop entry: start the local service if needed, then open the browser.
' Keep this file pure ASCII so Windows Script Host can read it under any codepage.
Option Explicit

Dim sh, fso, proj, app, nodeExe, url, i, ok
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

proj = fso.GetParentFolderName(WScript.ScriptFullName)
app = proj & "\studymate"
url = "http://localhost:5178/"

If Not fso.FileExists(app & "\server\index.js") Then
  MsgBox "Cannot find studymate\server\index.js", 48, "AiMate"
  WScript.Quit 1
End If

If Not Alive() Then
  nodeExe = "C:\Program Files\nodejs\node.exe"
  If Not fso.FileExists(nodeExe) Then nodeExe = "node"
  sh.CurrentDirectory = app
  sh.Run """" & nodeExe & """ """ & app & "\server\index.js""", 0, False
End If

ok = False
For i = 1 To 30
  If Alive() Then
    ok = True
    Exit For
  End If
  WScript.Sleep 500
Next

If ok Then
  sh.Run "rundll32.exe url.dll,FileProtocolHandler " & url, 1, False
Else
  MsgBox "AiMate service did not start. Check Node.js and port 5178.", 48, "AiMate"
End If

Function Alive()
  On Error Resume Next
  Dim h
  Set h = CreateObject("WinHttp.WinHttpRequest.5.1")
  h.Open "GET", "http://localhost:5178/api/health", False
  h.Send
  Alive = (Err.Number = 0 And h.Status = 200)
  On Error GoTo 0
End Function
