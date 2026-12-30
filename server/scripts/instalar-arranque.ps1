# Registra la tarea programada "Champion Sport Events", que mantiene la web en
# pie (mantener-en-pie.ps1). Se corre una sola vez, desde la carpeta de
# produccion:
#
#   powershell -ExecutionPolicy Bypass -File server\scripts\instalar-arranque.ps1
#
# Arranca al iniciar sesion este usuario, sin ventana (arranque-oculto.vbs), y
# la deja corriendo. Cada 5 minutos Windows revisa: si sigue en marcha no hace
# nada, y si alguien la cerro la vuelve a levantar. No pide permisos de
# administrador.
#
# Para apagar la web a proposito hay que deshabilitar la tarea ademas de
# detenerla, o vuelve sola. Para quitarla:
#
#   Unregister-ScheduledTask -TaskName 'Champion Sport Events' -Confirm:$false

$nombre = 'Champion Sport Events'
$script = Join-Path $PSScriptRoot 'arranque-oculto.vbs'
$usuario = "$env:USERDOMAIN\$env:USERNAME"

$accion = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\wscript.exe" `
  -Argument "//B //Nologo `"$script`""
$disparador = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $usuario),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5))
)
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$quien = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $nombre -Action $accion -Trigger $disparador -Settings $ajustes -Principal $quien `
  -Description 'Mantiene en pie la web de Champion Sport Events (puerto 3000), la que publica el tunel de Cloudflare.' -Force | Out-Null
Start-ScheduledTask -TaskName $nombre
Write-Output "Tarea '$nombre' registrada y en marcha."
