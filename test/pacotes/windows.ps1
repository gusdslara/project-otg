# Instala o .exe numa máquina Windows descartável, liga o OTG pelo mesmo roteiro do menu Iniciar e confere até a conta entrar.
param([string]$Instalador)
$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
# O wsl.exe avisa pela saída de erro, e o PowerShell 5 trataria o aviso como falha.
function Wsl { $ErrorActionPreference = 'Continue'; & wsl.exe @args 2>$null }
Start-Process $Instalador -ArgumentList '/S' -Wait
$Pasta = Join-Path $env:LOCALAPPDATA 'Programs\ProjectOTG'
foreach ($nome in 'otg.ps1', 'caixa.tar.gz', 'desinstalar.exe') { if (-not (Test-Path (Join-Path $Pasta $nome))) { throw "faltou $nome" } }
$Inicio = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').ProjectOTG
if ($Inicio -notmatch 'otg.ps1') { throw 'não volta com o Windows' }
Wsl --status
if ($LASTEXITCODE -ne 0) { throw 'esta máquina não tem WSL: a prova precisa dele' }

# O PowerShell que vem no Windows, não o novo: é ele que o atalho chama.
$liga = Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$Pasta\otg.ps1`"", 'ligar', '-Calado' -NoNewWindow -PassThru
$null = $liga.Handle
if (-not $liga.WaitForExit(900000)) { throw 'não ligou em 15 minutos' }
if ($liga.ExitCode -ne 0) { Get-Content "$env:LOCALAPPDATA\ProjectOTG\registro.txt*" -ErrorAction SilentlyContinue; throw "otg.ps1 ligar saiu com $($liga.ExitCode)" }
if ((Invoke-WebRequest -UseBasicParsing 'http://localhost:8787/health').StatusCode -ne 200) { throw 'o painel não abre no navegador do Windows' }
Write-Host '== o painel responde no Windows'

$prova = (Wsl -d ProjectOTG --exec wslpath -a ((Join-Path $PSScriptRoot 'dentro.sh') -replace '\\', '/')) | Select-Object -Last 1
cmd /c "wsl.exe -d ProjectOTG --cd ~ --exec sh $prova true 2>&1"
if ($LASTEXITCODE -ne 0) { throw 'a prova de dentro falhou' }

Start-Process (Join-Path $Pasta 'desinstalar.exe') -ArgumentList '/S', "_?=$Pasta" -Wait
if (@(Wsl --list --quiet) -contains 'ProjectOTG') { throw 'a caixa ficou depois de desinstalar' }
Write-Host '== desinstalado'
