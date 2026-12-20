Option Explicit

Dim shell, fso, appFolder, pathValue, pathParts, folder, nodePath, command

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appFolder = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = appFolder

pathValue = shell.ExpandEnvironmentStrings("%PATH%")
pathParts = Split(pathValue, ";")
nodePath = ""

For Each folder In pathParts
    folder = Replace(folder, """", "")
    If Len(folder) > 0 Then
        If fso.FileExists(folder & "\node.exe") Then
            nodePath = folder & "\node.exe"
            Exit For
        End If
    End If
Next

If Len(nodePath) = 0 Then
    MsgBox "Clipper potrzebuje Node.js. Zainstaluj wersję LTS ze strony nodejs.org, a potem uruchom Clipper ponownie.", vbExclamation, "Brak Node.js"
    CreateObject("WScript.Shell").Run "https://nodejs.org/", 1, False
    WScript.Quit 1
End If

command = """" & nodePath & """ """ & appFolder & "\start.js"""
shell.Run command, 0, False
