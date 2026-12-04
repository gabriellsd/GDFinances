$meta = Invoke-RestMethod -Uri 'https://api.github.com/repos/gabriellsd/GDFinances/contents/src/app/oauth/authorize/route.ts?ref=feat/chatgpt-finance-api' -Headers @{ 'User-Agent' = 'GDFinances-agent' }
$raw = (Invoke-WebRequest -Uri $meta.download_url -UseBasicParsing).Content
Write-Host ('feat oauthIssuer=' + $raw.Contains('oauthIssuer'))
$needle = 'set("iss"'
Write-Host ('feat set iss=' + $raw.Contains($needle))
$idx = $raw.IndexOf('decision')
if ($idx -ge 0) {
  Write-Host '---- snippet ----'
  Write-Host $raw.Substring($idx, [Math]::Min(1000, $raw.Length - $idx))
}

$meta2 = Invoke-RestMethod -Uri 'https://api.github.com/repos/gabriellsd/GDFinances/contents/src/app/oauth/authorize/route.ts?ref=fix/oauth-token-diagnostics' -Headers @{ 'User-Agent' = 'GDFinances-agent' }
$raw2 = (Invoke-WebRequest -Uri $meta2.download_url -UseBasicParsing).Content
Write-Host ('fix oauthIssuer=' + $raw2.Contains('oauthIssuer'))
Write-Host ('fix set iss=' + $raw2.Contains($needle))
