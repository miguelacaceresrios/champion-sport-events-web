# Mantiene la web en pie en este PC: arranca el servidor y, si se cae, lo
# vuelve a levantar a los 5 segundos. Lo lanza la tarea programada
# "Champion Sport Events" al iniciar sesion (ver instalar-arranque.ps1).
#
# Reiniciar la web despues de un despliegue: basta con cerrar el proceso node
# que escucha en el puerto 3000; este bucle lo levanta con el codigo nuevo.
#
# Lo que pasa queda en data/logs/servidor.log (lo del servidor y las lineas
# "[mantener]" de este vigilante).

$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
$logs = Join-Path $raiz 'data\logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$log = Join-Path $logs 'servidor.log'

function Anotar($texto) {
  $linea = '[mantener] {0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $texto
  Add-Content -Path $log -Value $linea -Encoding UTF8
}

Set-Location $raiz
Anotar "arranca el vigilante (node: $node)"
while ($true) {
  # Si otro proceso ya sirve el puerto 3000 (uno levantado a mano), no se
  # pisa: se espera a que se libere.
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
    Start-Sleep -Seconds 30
    continue
  }

  # El registro no crece sin fin: pasados 10 MB se guarda como .1.
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 10MB) { Move-Item $log "$log.1" -Force }

  Anotar 'levanta el servidor'
  # Con cmd y no con >> de PowerShell 5: asi el registro queda en UTF-8 y los
  # errores de node no llegan envueltos como errores de PowerShell.
  cmd /c "`"$node`" --env-file=.env server/index.js >> `"$log`" 2>&1"
  Anotar "el servidor se cerro (codigo $LASTEXITCODE); vuelve en 5 s"
  Start-Sleep -Seconds 5
}
