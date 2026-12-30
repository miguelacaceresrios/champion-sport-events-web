# Activa el reparto de Mercado Pago en la web en vivo (D101): abre la pagina de la
# clave, la guarda con claves-mercado-pago.ps1, reinicia la web y dice si quedo.
#   powershell -ExecutionPolicy Bypass -File server\scripts\conectar-mercado-pago.ps1
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$archivo = Join-Path $raiz '.env'
$texto = [IO.File]::ReadAllText($archivo)
$url = if ($texto -match '(?m)^APP_URL=([^\r\n]+)') { $Matches[1].Trim().Trim('"').TrimEnd('/') }
$id = if ($texto -match '(?m)^MP_ACCESS_TOKEN="?APP_USR-(\d+)-') { $Matches[1] }
if (-not $url -or -not $id) { Write-Host 'Falta APP_URL o MP_ACCESS_TOKEN en el .env.' -ForegroundColor Yellow; exit 1 }

Write-Host ''
Write-Host 'Se abre Mercado Pago. Entra con la cuenta de Champion y en la aplicacion numero' $id':'
Write-Host '  1. Editar la aplicacion: en URL de redireccionamiento pega  ' -NoNewline; Write-Host "$url/api/cobros/vuelta" -ForegroundColor Cyan
Write-Host '     y activa el uso de PKCE. Guarda.'
Write-Host '  2. En Credenciales de produccion copia el Client Secret.'
Write-Host ''
Start-Process 'https://www.mercadopago.com.co/developers/panel/app'
& (Join-Path $PSScriptRoot 'claves-mercado-pago.ps1') -Archivo $archivo
if ($LASTEXITCODE -eq 1) { exit 1 }

# La tarea de Windows vuelve a levantar la web en unos segundos.
$puerto = if ($texto -match '(?m)^PORT=(\d+)') { [int]$Matches[1] } else { 3000 }
foreach ($p in (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue | Select-Object -Expand OwningProcess -Unique)) {
  if ((Get-CimInstance Win32_Process -Filter "ProcessId=$p").CommandLine -match 'server/index\.js') { Stop-Process -Id $p -Force }
}
Write-Host 'Reiniciando la web...'
foreach ($i in 1..30) {
  Start-Sleep 2
  try { if ((Invoke-WebRequest "http://localhost:$puerto/" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { Write-Host 'Listo: la web esta arriba con el reparto activado.' -ForegroundColor Green; exit 0 } } catch { }
}
Write-Host 'La web no respondio. Revisa la tarea "Champion Sport Events".' -ForegroundColor Yellow
exit 1
