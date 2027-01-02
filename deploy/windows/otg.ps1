# Project OTG no Windows. O servidor precisa de Linux, e roda numa caixa própria do WSL 2, separada de qualquer outra que já exista.
#   otg.ps1 ligar | desligar | abrir | terminal | desinstalar      (-Calado não abre o navegador nem janelas)
param([ValidateSet('ligar', 'desligar', 'abrir', 'terminal', 'desinstalar')][string]$Acao = 'ligar', [switch]$Calado)
$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
$Nome = 'ProjectOTG'
$Pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$Disco = Join-Path $env:LOCALAPPDATA 'ProjectOTG\disco'
$Textos = @{
  pt = @{ wsl = 'O Project OTG precisa do WSL 2, que vem da Microsoft. O Windows vai pedir permissão para instalá-lo.'; reiniciar = 'O WSL foi instalado. Reinicie o computador e abra o Project OTG de novo pelo menu Iniciar.'; falhou = 'O WSL não foi instalado. Abra o PowerShell como administrador e rode: wsl --install --no-distribution'; preparando = 'Preparando o Project OTG. Só na primeira vez, e leva alguns minutos.'; ligando = 'Ligando o Project OTG.'; parou = 'O Project OTG não ligou. O motivo está em'; importar = 'A caixa não foi criada. A virtualização precisa estar ligada na BIOS do computador.' }
  en = @{ wsl = 'Project OTG needs WSL 2, from Microsoft. Windows will ask for permission to install it.'; reiniciar = 'WSL was installed. Restart the computer and open Project OTG again from the Start menu.'; falhou = 'WSL was not installed. Open PowerShell as administrator and run: wsl --install --no-distribution'; preparando = 'Setting up Project OTG. Only the first time, and it takes a few minutes.'; ligando = 'Starting Project OTG.'; parou = 'Project OTG did not start. The reason is in'; importar = 'The box was not created. Virtualization must be enabled in the BIOS of the computer.' }
  es = @{ wsl = 'Project OTG necesita WSL 2, de Microsoft. Windows pedirá permiso para instalarlo.'; reiniciar = 'WSL se instaló. Reinicia el equipo y abre Project OTG de nuevo desde el menú Inicio.'; falhou = 'WSL no se instaló. Abre PowerShell como administrador y ejecuta: wsl --install --no-distribution'; preparando = 'Preparando Project OTG. Solo la primera vez, y tarda unos minutos.'; ligando = 'Encendiendo Project OTG.'; parou = 'Project OTG no encendió. El motivo está en'; importar = 'La caja no se creó. La virtualización debe estar activada en la BIOS del equipo.' }
  fr = @{ wsl = 'Project OTG a besoin de WSL 2, de Microsoft. Windows va demander la permission de l''installer.'; reiniciar = 'WSL est installé. Redémarrez l''ordinateur et rouvrez Project OTG depuis le menu Démarrer.'; falhou = 'WSL n''a pas été installé. Ouvrez PowerShell en administrateur et lancez : wsl --install --no-distribution'; preparando = 'Préparation de Project OTG. Seulement la première fois, pendant quelques minutes.'; ligando = 'Démarrage de Project OTG.'; parou = 'Project OTG n''a pas démarré. La raison est dans'; importar = 'La boîte n''a pas été créée. La virtualisation doit être activée dans le BIOS de l''ordinateur.' }
}
$Lingua = (Get-UICulture).TwoLetterISOLanguageName
if (-not $Textos.ContainsKey($Lingua)) { $Lingua = 'en' }
$T = $Textos[$Lingua]
function Diga([string]$Texto, [switch]$Erro) {
  Write-Host $Texto
  if (-not $Calado) { Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show($Texto, 'Project OTG', 'OK', $(if ($Erro) { 'Error' } else { 'Information' })) }
}
# O wsl.exe escreve avisos na saída de erro, e isso não é falha: quem diz é o código de saída.
function Wsl { $ErrorActionPreference = 'Continue'; & wsl.exe @args 2>$null }
function Existe { @(Wsl --list --quiet) -replace "`0", '' | Where-Object { $_.Trim() -eq $Nome } | Select-Object -First 1 }

if ($Acao -eq 'desinstalar') {
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name $Nome -ErrorAction SilentlyContinue
  if (Existe) { Wsl -d $Nome --exec /usr/local/bin/otg-caixa desligar | Out-Null; Wsl --unregister $Nome | Out-Null }
  exit 0
}
if ($Acao -eq 'desligar') { if (Existe) { Wsl -d $Nome --exec /usr/local/bin/otg-caixa desligar; Wsl --terminate $Nome | Out-Null }; exit 0 }
if ($Acao -eq 'terminal') { & wsl.exe -d $Nome --cd '~'; exit $LASTEXITCODE }

Wsl --status | Out-Null
if ($LASTEXITCODE -ne 0) {
  if ($Calado) { exit 1 }
  Diga $T.wsl
  try { $instalou = Start-Process wsl.exe -ArgumentList '--install', '--no-distribution' -Verb RunAs -Wait -PassThru } catch { Diga $T.falhou -Erro; exit 1 }
  if ($instalou.ExitCode -ne 0) { Diga $T.falhou -Erro; exit 1 }
  Diga $T.reiniciar
  exit 0
}
$Nova = -not (Existe)
if ($Nova) {
  Write-Host $T.preparando
  New-Item -ItemType Directory -Force -Path $Disco | Out-Null
  Wsl --import $Nome $Disco (Join-Path $Pasta 'caixa.tar.gz') --version 2
  if ($LASTEXITCODE -ne 0) { Diga $T.importar -Erro; exit 1 }
}
$Registro = Join-Path $env:LOCALAPPDATA 'ProjectOTG\registro.txt'
function Endereco {
  $linha = Wsl -d $Nome --exec /usr/local/bin/otg-caixa endereco | Where-Object { "$_".StartsWith('{') } | Select-Object -Last 1
  if ($linha) { try { return ($linha | ConvertFrom-Json).url } catch { } }
}
function Responde { try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 'http://localhost:8787/health').StatusCode -eq 200 } catch { return $false } }
if (-not (Responde)) {
  if (-not $Nova) { Write-Host $T.ligando }
  # Este processo escondido segura a caixa: o WSL desliga a que não tem nenhum programa do Windows ligado a ela.
  $processo = Start-Process wsl.exe -ArgumentList '-d', $Nome, '--exec', '/usr/local/bin/otg-caixa', 'ligar' -WindowStyle Hidden -PassThru -RedirectStandardOutput $Registro -RedirectStandardError "$Registro.erros"
  $ate = (Get-Date).AddMinutes(10)
  while (-not (Responde)) {
    if ($processo.HasExited -or (Get-Date) -gt $ate) { Diga "$($T.parou) $Registro" -Erro; exit 1 }
    Start-Sleep -Seconds 2
  }
}
if (-not $Calado) { $url = Endereco; if (-not $url) { $url = 'http://localhost:8787' }; Start-Process $url }
