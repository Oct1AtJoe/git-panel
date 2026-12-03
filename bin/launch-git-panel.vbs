Set sh = CreateObject("WScript.Shell")
nodeExe = "C:\Users\Administrator\.local\bin\nodejs24\node.exe"
scriptPath = "E:\vibeCoding\git-panel\bin\git-panel.mjs"
If WScript.Arguments.Count > 0 Then
  targetArg = " """ & WScript.Arguments(0) & """"
Else
  targetArg = ""
End If
sh.Run """" & nodeExe & """ """ & scriptPath & """" & targetArg, 0, False
