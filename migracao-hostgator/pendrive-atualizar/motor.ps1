# Atualiza o motor do WhatsApp do El Shadday para usar a HostGator.
param([ValidateSet('Chave','Atualizar','Voltar')][string]$Acao, [string]$Pasta = '')
$ErrorActionPreference = 'Stop'
$ApiUrl = 'https://www.elshaddaydeliveryebuffet.com.br/api/'
$aqui = $PSScriptRoot
$cfgPendrive = Join-Path $aqui 'motor-hostgator.json'

function Fim($msg) { Write-Host ''; Write-Host $msg -ForegroundColor Red; exit 1 }

function Achar-Pasta {
  if ($Pasta) { return $Pasta }
  $lista = @()
  $atalho = Join-Path ([Environment]::GetFolderPath('Startup')) 'Motor WhatsApp El Shadday.lnk'
  if (Test-Path -LiteralPath $atalho) {
    $alvo = (New-Object -ComObject WScript.Shell).CreateShortcut($atalho).TargetPath
    if ($alvo) { $lista += (Split-Path $alvo -Parent) }
  }
  $lista += 'C:\ElShadday-WhatsApp', (Join-Path ([Environment]::GetFolderPath('Desktop')) 'ElShadday-WhatsApp')
  foreach ($p in $lista) { if (Test-Path -LiteralPath (Join-Path $p 'server\whatsapp-service.js')) { return $p } }
  return (Read-Host 'Nao achei a pasta do motor. Cole aqui o caminho dela (ex.: C:\ElShadday-WhatsApp)').Trim('"', ' ')
}

function Parar-Motor {
  $nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server/whatsapp-service.js*' })
  foreach ($n in $nodes) {
    $pai = Get-CimInstance Win32_Process -Filter "ProcessId=$($n.ParentProcessId)"
    # A janela preta reabre o motor sozinha: fecha ela primeiro
    if ($pai -and $pai.Name -eq 'cmd.exe' -and $pai.CommandLine -like '*iniciar-whatsapp*') { Stop-Process -Id $pai.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $n.ProcessId -Force -ErrorAction SilentlyContinue
  }
  if ($nodes.Count) { Start-Sleep -Seconds 2 }
  Write-Host "Motor antigo parado ($($nodes.Count) aberto)."
}

function Abrir-Motor($dir) {
  Start-Process -FilePath (Join-Path $dir 'iniciar-whatsapp.bat') -WorkingDirectory $dir
}

if ($Acao -eq 'Chave') {
  if (-not (Test-Path -LiteralPath $cfgPendrive)) {
    $b = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    $chave = -join ($b | ForEach-Object { $_.ToString('x2') })
    [IO.File]::WriteAllText($cfgPendrive, (@{ apiUrl = $ApiUrl; engineKey = $chave } | ConvertTo-Json))
  }
  $chave = (Get-Content -LiteralPath $cfgPendrive -Raw | ConvertFrom-Json).engineKey
  $linha = "    'engine_key' => '$chave',"
  Set-Clipboard -Value $linha
  Write-Host 'Chave pronta e ja copiada. No elshadday-config.php da HostGator, troque a LINHA 8 inteira por esta (Ctrl+V):'
  Write-Host ''
  Write-Host $linha -ForegroundColor Yellow
  Write-Host ''
  Write-Host 'Nao mande esta chave para ninguem. Ela tambem ficou salva no pendrive.'
  exit 0
}

$dir = Achar-Pasta
if (-not (Test-Path -LiteralPath (Join-Path $dir 'server\whatsapp-service.js'))) { Fim "Nao achei o motor em: $dir. Nada foi mudado." }
Write-Host "Pasta do motor: $dir"
$cfgMotor = Join-Path $dir 'motor-hostgator.json'

if ($Acao -eq 'Voltar') {
  if (-not (Test-Path -LiteralPath $cfgMotor)) { Fim 'O motor ja esta no modo antigo (Supabase). Nada foi mudado.' }
  Parar-Motor
  Move-Item -LiteralPath $cfgMotor -Destination "$cfgMotor.desligado" -Force
  Abrir-Motor $dir
  Write-Host 'Pronto: o motor voltou a usar o Supabase (site antigo).' -ForegroundColor Green
  exit 0
}

# Confere TUDO antes de mexer em qualquer coisa
if (-not (Test-Path -LiteralPath $cfgPendrive)) { Fim 'Falta a chave: rode antes o "1-GERAR-CHAVE". Nada foi mudado.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fim 'Node.js nao encontrado neste PC. Nada foi mudado.' }
if (-not (Test-Path -LiteralPath (Join-Path $dir 'node_modules\@whiskeysockets\baileys'))) { Fim 'A pasta do motor esta incompleta (node_modules). Nada foi mudado.' }
$cfg = Get-Content -LiteralPath $cfgPendrive -Raw | ConvertFrom-Json
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $r = Invoke-RestMethod -Uri $cfg.apiUrl -Method Post -ContentType 'application/json' -Headers @{ 'X-Engine-Key' = $cfg.engineKey } -Body '{"action":"poll"}' -TimeoutSec 20
  if ($null -eq $r.data.cursor) { throw 'resposta inesperada' }
} catch { Fim "A HostGator nao aceitou a chave ou esta sem internet. Nada foi mudado.`n$($_.Exception.Message)" }
Write-Host 'HostGator respondeu e aceitou a chave.'

Parar-Motor
$bkp = Join-Path $dir ('backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $bkp | Out-Null
Copy-Item -LiteralPath (Join-Path $dir 'server') -Destination $bkp -Recurse
if (Test-Path -LiteralPath (Join-Path $dir 'data')) { Copy-Item -LiteralPath (Join-Path $dir 'data') -Destination $bkp -Recurse }
Write-Host "Copia de seguranca: $bkp"
Copy-Item -LiteralPath (Join-Path $aqui 'server\whatsapp-service.js') -Destination (Join-Path $dir 'server\whatsapp-service.js') -Force
New-Item -ItemType Directory -Path (Join-Path $dir 'shared') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $aqui 'shared\hostgatorClient.js') -Destination (Join-Path $dir 'shared\hostgatorClient.js') -Force
Copy-Item -LiteralPath $cfgPendrive -Destination $cfgMotor -Force
Abrir-Motor $dir
Write-Host ''
Write-Host 'PRONTO! Na janela preta que abriu devem aparecer:' -ForegroundColor Green
Write-Host '  "Usando a API da HostGator"  e  "CONECTADO COM SUCESSO"'
Write-Host 'Minimize a janela preta, nao feche. Deu problema? Use o VOLTAR-AO-ANTIGO.'
