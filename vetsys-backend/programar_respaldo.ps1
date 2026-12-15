# Registra el respaldo diario de VetSys en el Programador de tareas de Windows.
# Ejecutar una sola vez en PowerShell (se recomienda "Ejecutar como administrador").

$ErrorActionPreference = "Stop"

$script = Join-Path $PSScriptRoot "respaldar_db.py"
$python = (Get-Command python).Source
$hora = "22:00"

if (-not (Test-Path $script)) {
    throw "No se encontró respaldar_db.py en $PSScriptRoot"
}

$accion = New-ScheduledTaskAction `
    -Execute $python `
    -Argument "`"$script`"" `
    -WorkingDirectory $PSScriptRoot

$disparador = New-ScheduledTaskTrigger -Daily -At $hora
$ajustes = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15)

Register-ScheduledTask `
    -TaskName "VetSys - Respaldo diario" `
    -Action $accion `
    -Trigger $disparador `
    -Settings $ajustes `
    -Description "Respaldo diario de la base de datos VetSys (conserva 7 días)." `
    -Force | Out-Null

Write-Host "Tarea programada creada: VetSys - Respaldo diario (todos los días a las $hora)."
Write-Host "Puedes probarla ahora con: Start-ScheduledTask -TaskName 'VetSys - Respaldo diario'"
