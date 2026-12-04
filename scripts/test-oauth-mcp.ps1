<#
.SYNOPSIS
  Teste ponta a ponta do OAuth MCP do GDFinances (fora do ChatGPT).

.DESCRIPTION
  1) Valida discovery (JSON, nao HTML/Protection)
  2) Registra cliente publico via DCR
  3) Abre o authorize no navegador com PKCE
  4) Captura o code em http://localhost:8765/callback
  5) Troca code -> token (body + Basic Auth)
  6) Chama MCP tools/list com o access_token

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\test-oauth-mcp.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\test-oauth-mcp.ps1 -BaseUrl "https://gdfinances-git-feat-chatgpt-finance-api-gabriellsds-projects.vercel.app"
#>

[CmdletBinding()]
param(
  [string]$BaseUrl = "https://gdfinances-git-feat-chatgpt-finance-api-gabriellsds-projects.vercel.app",
  [int]$CallbackPort = 8765
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Step($n, $msg) {
  Write-Host ""
  Write-Host ("[{0}] {1}" -f $n, $msg) -ForegroundColor Cyan
}

function Assert-JsonResponse([Microsoft.PowerShell.Commands.WebResponseObject]$Response, [string]$Label) {
  $ct = [string]$Response.Headers["Content-Type"]
  if ($ct -notmatch "json") {
    $preview = $Response.Content.Substring(0, [Math]::Min(120, $Response.Content.Length)).Replace("`n", " ")
    throw "$Label retornou Content-Type='$ct' (esperado JSON). Possivel Vercel Deployment Protection. Preview: $preview"
  }
}

function Get-Json($Url) {
  $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 30
  Assert-JsonResponse $resp $Url
  return ($resp.Content | ConvertFrom-Json)
}

function New-PkcePair {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $verifier = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $hash = $sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($verifier))
  $challenge = [Convert]::ToBase64String($hash).TrimEnd("=").Replace("+", "-").Replace("/", "_")
  return @{ Verifier = $verifier; Challenge = $challenge }
}

$BaseUrl = $BaseUrl.TrimEnd("/")
# Importante: use localhost, NAO 127.0.0.1.
# No authorize do preview, 127.0.0.1 falha no match do redirect_uri ("Cliente não reconhecido"),
# enquanto http://localhost:PORT/callback funciona.
$redirectUri = "http://localhost:$CallbackPort/callback"
$resource = "$BaseUrl/api/assistant/mcp"
$state = [guid]::NewGuid().ToString("N")

Write-Host "GDFinances OAuth MCP — teste local" -ForegroundColor Green
Write-Host "BaseUrl: $BaseUrl"
Write-Host "Resource: $resource"
Write-Host "Redirect: $redirectUri"

# --- 1) Preflight ---
Write-Step 1 "Preflight: discovery e protected resource"
$as = Get-Json "$BaseUrl/.well-known/oauth-authorization-server"
Write-Host ("  issuer={0}" -f $as.issuer)
Write-Host ("  token_endpoint={0}" -f $as.token_endpoint)
Write-Host ("  auth_methods={0}" -f ($as.token_endpoint_auth_methods_supported -join ", "))
Write-Host ("  iss_param_supported={0}" -f $as.authorization_response_iss_parameter_supported)

if ($as.issuer -ne $BaseUrl) {
  Write-Host "AVISO: issuer ($($as.issuer)) != BaseUrl ($BaseUrl). Use o mesmo host do OAUTH_ISSUER." -ForegroundColor Yellow
}

$prmCandidates = @(
  "$BaseUrl/.well-known/oauth-protected-resource/api/assistant/mcp",
  "$BaseUrl/.well-known/oauth-protected-resource",
  "$BaseUrl/api/assistant/mcp/oauth-protected-resource"
)
$prm = $null
foreach ($u in $prmCandidates) {
  try {
    $prm = Get-Json $u
    Write-Host "  protected resource OK: $u"
    break
  } catch {
    Write-Host "  skip $u"
  }
}
if (-not $prm) { throw "Nenhum endpoint de protected resource respondeu JSON." }
if ($prm.resource -ne $resource) {
  Write-Host "AVISO: resource metadata ($($prm.resource)) != $resource" -ForegroundColor Yellow
}

# --- 2) DCR ---
Write-Step 2 "Registro dinamico de cliente (DCR)"
$regBody = @{
  client_name = "GDFinances OAuth Test"
  redirect_uris = @($redirectUri)
  token_endpoint_auth_method = "none"
  grant_types = @("authorization_code", "refresh_token")
  response_types = @("code")
} | ConvertTo-Json

try {
  $regResp = Invoke-WebRequest -Uri "$BaseUrl/oauth/register" -Method POST -ContentType "application/json" -Body $regBody -UseBasicParsing -TimeoutSec 30
} catch {
  $detail = $_.Exception.Message
  if ($_.Exception.Response) {
    $reader = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
    $detail = $reader.ReadToEnd()
  }
  Write-Host @"

DCR FALHOU. O ChatGPT tambem precisa deste endpoint.
Corrija no Preview Vercel / Supabase:
  1) SUPABASE_SERVICE_ROLE_KEY configurada no ambiente Preview
  2) Migration 20261030090000_chatgpt_oauth_authorization_server.sql aplicada no banco Preview
  3) OAUTH_ISSUER / chaves JWT configuradas
Detalhe: $detail
"@ -ForegroundColor Red
  throw "DCR falhou: $detail"
}
if ($regResp.StatusCode -ne 201 -and $regResp.StatusCode -ne 200) {
  throw "DCR falhou: HTTP $($regResp.StatusCode) $($regResp.Content)"
}
$client = $regResp.Content | ConvertFrom-Json
$clientId = $client.client_id
if (-not $clientId) { throw "DCR nao retornou client_id: $($regResp.Content)" }
Write-Host "  client_id=$clientId"

# --- 3) PKCE + authorize ---
Write-Step 3 "Authorize no navegador (faca login e clique Autorizar)"
$pkce = New-PkcePair
$authUrl = New-Object System.UriBuilder "$BaseUrl/oauth/authorize"
$q = [System.Web.HttpUtility]::ParseQueryString([string]::Empty)
# System.Web may be unavailable in PowerShell Core — build manually
$query = @(
  "response_type=code",
  "client_id=$([uri]::EscapeDataString($clientId))",
  "redirect_uri=$([uri]::EscapeDataString($redirectUri))",
  "scope=$([uri]::EscapeDataString('finance:read offline_access'))",
  "state=$([uri]::EscapeDataString($state))",
  "code_challenge=$([uri]::EscapeDataString($pkce.Challenge))",
  "code_challenge_method=S256",
  "resource=$([uri]::EscapeDataString($resource))"
) -join "&"
$authorizeUrl = "$BaseUrl/oauth/authorize?$query"
Write-Host "  Opening: $authorizeUrl"

$code = $null
$returnedState = $null
$returnedIss = $null
$errorCode = $null
$reqUrl = $null

function Start-CallbackListener([int]$Port) {
  $prefix = "http://localhost:$Port/"
  $listener = [System.Net.HttpListener]::new()
  $listener.Prefixes.Add($prefix)
  try {
    $listener.Start()
    return $listener
  } catch {
    try { $listener.Close() } catch {}
    # Reserva ACL do HttpListener (comum no Windows sem admin).
    $user = "$env:USERDOMAIN\$env:USERNAME"
    if (-not $env:USERDOMAIN) { $user = $env:USERNAME }
    Write-Host "  Listener bloqueado ($($_.Exception.Message)). Tentando netsh urlacl para $user ..." -ForegroundColor Yellow
    try {
      Start-Process -FilePath "netsh" -ArgumentList @("http","add","urlacl","url=$prefix","user=$user") -Wait -WindowStyle Hidden -ErrorAction Stop | Out-Null
    } catch {}
    $listener2 = [System.Net.HttpListener]::new()
    $listener2.Prefixes.Add($prefix)
    try {
      $listener2.Start()
      return $listener2
    } catch {
      try { $listener2.Close() } catch {}
      return $null
    }
  }
}

$listener = Start-CallbackListener -Port $CallbackPort
if ($listener) {
  Start-Process $authorizeUrl | Out-Null
  Write-Host "  Aguardando callback em $redirectUri ..." -ForegroundColor Yellow
  $ctx = $listener.GetContext()
  $reqUrl = $ctx.Request.Url
  $code = $ctx.Request.QueryString["code"]
  $returnedState = $ctx.Request.QueryString["state"]
  $returnedIss = $ctx.Request.QueryString["iss"]
  $errorCode = $ctx.Request.QueryString["error"]

  $html = if ($code) {
    "<html><body style='font:16px system-ui;padding:40px'><h1>Codigo recebido</h1><p>Pode voltar ao terminal.</p></body></html>"
  } else {
    "<html><body style='font:16px system-ui;padding:40px'><h1>Falha</h1><p>error=$errorCode</p></body></html>"
  }
  $buffer = [Text.Encoding]::UTF8.GetBytes($html)
  $ctx.Response.StatusCode = 200
  $ctx.Response.ContentType = "text/html; charset=utf-8"
  $ctx.Response.OutputStream.Write($buffer, 0, $buffer.Length)
  $ctx.Response.Close()
  $listener.Stop()
  $listener.Close()
} else {
  Write-Host "  Nao foi possivel abrir listener local (ACL do Windows)." -ForegroundColor Yellow
  Write-Host "  Modo manual: autorize no navegador; a pagina vai falhar ao abrir localhost — isso e esperado." -ForegroundColor Yellow
  Write-Host "  Depois copie a URL completa da barra de enderecos (começa com http://localhost:8765/callback?code=...)" -ForegroundColor Yellow
  Start-Process $authorizeUrl | Out-Null
  $pasted = Read-Host "Cole aqui a URL completa do callback"
  if (-not $pasted) { throw "Callback URL vazia." }
  try {
    $reqUrl = [Uri]$pasted.Trim().Trim('"')
  } catch {
    throw "URL de callback invalida: $pasted"
  }
  $map = @{}
  foreach ($pair in $reqUrl.Query.TrimStart('?').Split('&')) {
    if (-not $pair) { continue }
    $kv = $pair.Split('=', 2)
    $k = [uri]::UnescapeDataString($kv[0])
    $v = if ($kv.Count -gt 1) { [uri]::UnescapeDataString($kv[1]) } else { "" }
    $map[$k] = $v
  }
  $code = $map['code']
  $returnedState = $map['state']
  $returnedIss = $map['iss']
  $errorCode = $map['error']
}

Write-Host "  callback=$reqUrl"
Write-Host "  iss=$returnedIss"
if ($errorCode) { throw "Authorize retornou error=$errorCode" }
if (-not $code) { throw "Callback sem code." }
if ($returnedState -ne $state) { throw "state mismatch." }
if ($returnedIss -and $returnedIss -ne $as.issuer) {
  throw "iss mismatch: callback=$returnedIss metadata=$($as.issuer)"
}
Write-Host "  code recebido (oculto) + iss/state OK" -ForegroundColor Green

# --- 4) Token exchange (body client_id) ---
Write-Step 4 "Troca code -> token (client_id no body)"
$tokenBody = @(
  "grant_type=authorization_code",
  "code=$([uri]::EscapeDataString($code))",
  "redirect_uri=$([uri]::EscapeDataString($redirectUri))",
  "client_id=$([uri]::EscapeDataString($clientId))",
  "code_verifier=$([uri]::EscapeDataString($pkce.Verifier))",
  "resource=$([uri]::EscapeDataString($resource))"
) -join "&"

try {
  $tokenResp = Invoke-WebRequest -Uri "$BaseUrl/oauth/token" -Method POST -ContentType "application/x-www-form-urlencoded" -Body $tokenBody -UseBasicParsing -TimeoutSec 30
  Assert-JsonResponse $tokenResp "token"
  $tokenJson = $tokenResp.Content | ConvertFrom-Json
  Write-Host ("  OK token_type={0} expires_in={1} scope={2}" -f $tokenJson.token_type, $tokenJson.expires_in, $tokenJson.scope) -ForegroundColor Green
} catch {
  $msg = $_.Exception.Message
  if ($_.Exception.Response) {
    $reader = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
    $msg = $reader.ReadToEnd()
  }
  throw "Token exchange (body) falhou: $msg"
}

if (-not $tokenJson.access_token) { throw "Resposta sem access_token." }

# --- 5) Token exchange style ChatGPT (Basic Auth, sem client_id no body) ---
Write-Step 5 "Simula ChatGPT: Basic Auth sem client_id no body (precisa do fix deployado)"
$basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${clientId}:"))
# Precisa de um NOVO code — o anterior ja foi consumido. Este passo so valida o endpoint com grant invalido/missing
# para confirmar se o servidor ACEITA Basic. Usamos refresh se existir; senao um probe de missing_code.
$probeBody = @(
  "grant_type=authorization_code",
  "code=probe_invalid_code_for_basic_auth",
  "redirect_uri=$([uri]::EscapeDataString($redirectUri))",
  "code_verifier=$([uri]::EscapeDataString($pkce.Verifier))",
  "resource=$([uri]::EscapeDataString($resource))"
) -join "&"

try {
  $probe = Invoke-WebRequest -Uri "$BaseUrl/oauth/token" -Method POST -ContentType "application/x-www-form-urlencoded" -Body $probeBody -Headers @{ Authorization = "Basic $basic" } -UseBasicParsing -TimeoutSec 30
  Write-Host "  inesperado: probe retornou $($probe.StatusCode)" -ForegroundColor Yellow
} catch {
  $status = $null
  $bodyText = $_.Exception.Message
  if ($_.Exception.Response) {
    $status = [int]$_.Exception.Response.StatusCode
    $reader = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
    $bodyText = $reader.ReadToEnd()
  }
  if ($bodyText -match 'invalid_grant' -or $bodyText -match 'authorization_code') {
    Write-Host "  Basic Auth aceito (falhou no code, como esperado): $bodyText" -ForegroundColor Green
  } elseif ($bodyText -match 'missing_client_id') {
    Write-Host "  FIX AINDA NAO DEPLOYADO: servidor exige client_id no body. $bodyText" -ForegroundColor Yellow
  } else {
    Write-Host "  Probe Basic Auth: HTTP $status $bodyText" -ForegroundColor Yellow
  }
}

# --- 6) MCP tools/list ---
Write-Step 6 "MCP tools/list com Bearer access_token"
$mcpBody = @{
  jsonrpc = "2.0"
  id = 1
  method = "tools/list"
  params = @{}
} | ConvertTo-Json -Compress

$mcpResp = Invoke-WebRequest -Uri $resource -Method POST -ContentType "application/json" -Headers @{ Authorization = "Bearer $($tokenJson.access_token)" } -Body $mcpBody -UseBasicParsing -TimeoutSec 60
$mcpJson = $mcpResp.Content | ConvertFrom-Json
if ($mcpJson.error) { throw "MCP error: $($mcpResp.Content)" }
$toolCount = @($mcpJson.result.tools).Count
Write-Host "  tools/list OK — $toolCount ferramentas" -ForegroundColor Green
@($mcpJson.result.tools) | Select-Object -First 8 | ForEach-Object { Write-Host ("   - {0}" -f $_.name) }

Write-Host ""
Write-Host "SUCESSO. O Authorization Server troca code->token e o MCP aceita o JWT." -ForegroundColor Green
Write-Host "Proximo: use esta mesma BaseUrl no conector ChatGPT e desligue Deployment Protection no preview."
Write-Host "Access token (primeiros 24 chars): $($tokenJson.access_token.Substring(0, [Math]::Min(24, $tokenJson.access_token.Length)))..."
