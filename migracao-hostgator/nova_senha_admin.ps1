# Cria uma senha nova para o usuario "admin" do painel na HostGator.
# A senha nao aparece na tela nem e salva: so o hash (embaralhado) vai para o arquivo.
$ErrorActionPreference = 'Stop'
function Ler($texto) {
  $s = Read-Host $texto -AsSecureString
  return [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)).Trim()
}
Write-Host 'Nova senha do painel El Shadday (usuario: admin)'
Write-Host 'Use pelo menos 8 caracteres, sem acentos. Nada aparece enquanto voce digita.'
Write-Host ''
while ($true) {
  $a = Ler 'Senha nova'
  if ($a -notmatch '^[\x21-\x7E]{8,60}$') { Write-Host 'Use de 8 a 60 caracteres, sem acentos nem espacos.' -ForegroundColor Yellow; continue }
  if ($a -cne (Ler 'Repita a senha')) { Write-Host 'As duas ficaram diferentes. Tente de novo.' -ForegroundColor Yellow; continue }
  break
}
$env:ELSH_SENHA = $a
$hash = & php -r 'echo password_hash(getenv(chr(69).chr(76).chr(83).chr(72).chr(95).chr(83).chr(69).chr(78).chr(72).chr(65)), PASSWORD_BCRYPT);'
Remove-Item Env:\ELSH_SENHA
$a = $null
if ("$hash" -notmatch '^\$2y\$\d\d\$[./A-Za-z0-9]{53}$') { Write-Host 'Nao consegui gerar a senha (PHP). Nada foi mudado.' -ForegroundColor Red; exit 1 }
$sql = "USE ``ped25979_elshadday``;`r`nUPDATE app_users SET password_hash = '$hash' WHERE id = 'user_master_01' AND username = 'admin';`r`nDELETE FROM api_sessions WHERE user_id = 'user_master_01';`r`n"
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'saida\08_nova_senha.sql'), $sql)
Write-Host ''
Write-Host 'Pronto! Guarde a senha e avise o Claude para ele aplicar no site.' -ForegroundColor Green
