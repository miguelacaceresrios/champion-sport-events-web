' Lanza mantener-en-pie.ps1 sin ninguna ventana. Lo corre la tarea programada
' "Champion Sport Events" (ver instalar-arranque.ps1).
'
' Con powershell.exe -WindowStyle Hidden la ventana alcanza a abrirse (y con
' Windows Terminal puede quedarse); al cerrarla se caia la web. wscript no
' tiene consola, y el 0 crea la de PowerShell oculta desde el principio.
'
' Espera a que termine (True) para que la tarea siga "En ejecucion" y Windows
' no levante un segundo vigilante.
Dim fso, shell, script
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
script = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "mantener-en-pie.ps1")
WScript.Quit shell.Run("powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & script & """", 0, True)
