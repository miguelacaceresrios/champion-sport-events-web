# Pone en el .env las tres claves del reparto de Mercado Pago (D88).
# El Client ID sale del MP_ACCESS_TOKEN que ya está; el Client Secret se escribe
# oculto y nunca se muestra; la clave de cifrado se genera una sola vez.
#   powershell -ExecutionPolicy Bypass -File server\scripts\claves-mercado-pago.ps1
param([string]$Archivo = (Join-Path $PSScriptRoot '..\..\.env'), [securestring]$Secreto)
$ErrorActionPreference = 'Stop'
try {
  $Archivo = (Resolve-Path $Archivo).Path
  $texto = [IO.File]::ReadAllText($Archivo)
  function Get-Valor($clave) { if ($texto -match "(?m)^$clave=([^\r\n]*)") { $Matches[1].Trim().Trim('"') } }

  if ((Get-Valor 'MP_ACCESS_TOKEN') -notmatch '^APP_USR-(\d+)-') { throw 'El MP_ACCESS_TOKEN no está o no es de producción (APP_USR-...).' }
  $id = $Matches[1]
  if (-not $Secreto) { $Secreto = Read-Host 'Pega el Client Secret y presiona Enter (no se ve)' -AsSecureString }
  $claro = (New-Object Net.NetworkCredential('', $Secreto)).Password.Trim()
  if ($claro -notmatch '^[A-Za-z0-9]{20,80}$') { throw 'Eso no parece un Client Secret: son solo letras y números. No cambié nada.' }

  # Si ya hay clave de cifrado se conserva: cambiarla deja sin abrir las cuentas conectadas.
  $cifrado = Get-Valor 'MP_CLAVE_CIFRADO'
  if ($cifrado -and $cifrado -notmatch '^[0-9a-fA-F]{64}$') { throw 'MP_CLAVE_CIFRADO ya existe y no sirve. Revísala a mano. No cambié nada.' }
  if (-not $cifrado) {
    $bytes = New-Object byte[] 32
    $azar = [Security.Cryptography.RandomNumberGenerator]::Create(); $azar.GetBytes($bytes); $azar.Dispose()
    $cifrado = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  }

  $texto = [regex]::Replace($texto, '(?m)^(MP_CLIENT_ID|MP_CLIENT_SECRET|MP_CLAVE_CIFRADO)=[^\r\n]*(\r?\n|$)', '').TrimEnd()
  $texto += "`r`nMP_CLIENT_ID=$id`r`nMP_CLIENT_SECRET=$claro`r`nMP_CLAVE_CIFRADO=$cifrado`r`n"
  [IO.File]::WriteAllText($Archivo, $texto, (New-Object Text.UTF8Encoding($false)))
  Write-Host 'Listo: las tres claves quedaron guardadas. Falta reiniciar la web para que las tome.'
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Yellow
  exit 1
}
