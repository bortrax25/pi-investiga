# Reinicia SearXNG (pi-investiga): cierra SOLO los python.exe que corren searx.webapp y relanza la tarea.
$viejos = Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object { $_.CommandLine -like '*searx.webapp*' }
foreach ($p in $viejos) { Write-Output "cerrando python $($p.ProcessId)"; Stop-Process -Id $p.ProcessId -Force }
schtasks /end /tn SearXNG | Out-Null
schtasks /run /tn SearXNG | Out-Null
Start-Sleep -Seconds 15
$n = (Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object { $_.CommandLine -like '*searx.webapp*' } | Measure-Object).Count
Write-Output "servidores SearXNG activos: $n"
