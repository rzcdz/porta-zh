Dim fso, shell, scriptDir, ps1Path, cmd, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1Path = fso.BuildPath(scriptDir, "launch-antigravity-with-porta.ps1")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1Path & """"
For i = 0 To WScript.Arguments.Count - 1
    cmd = cmd & " """ & Replace(WScript.Arguments(i), """", """""") & """"
Next
shell.Run cmd, 0, False
