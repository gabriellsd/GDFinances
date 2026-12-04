$base = "https://gdfinances-git-feat-chatgpt-finance-api-gabriellsds-projects.vercel.app"
$html = (Invoke-WebRequest "$base/login" -UseBasicParsing).Content
$pattern = '/_next/static/[^"\x27]+\.js'
$chunks = [regex]::Matches($html, $pattern) | ForEach-Object { $_.Value } | Select-Object -Unique
Write-Host "CHUNKS=$($chunks.Count)"
$found = New-Object System.Collections.Generic.HashSet[string]
foreach ($c in $chunks) {
  try {
    $js = (Invoke-WebRequest ($base + $c) -UseBasicParsing).Content
    foreach ($m in [regex]::Matches($js, 'https://[a-z0-9]+\.supabase\.co')) {
      [void]$found.Add($m.Value)
    }
  } catch {}
}
Write-Host "SUPABASE_URLS_IN_BUNDLE:"
$found | ForEach-Object { Write-Host $_ }
if ($found.Count -eq 0) {
  Write-Host "Nenhuma URL encontrada nos chunks do HTML; tentando _next/static/chunks..."
  try {
    $idx = (Invoke-WebRequest "$base/_next/static/chunks/" -UseBasicParsing).Content
    Write-Host $idx.Substring(0, [Math]::Min(200, $idx.Length))
  } catch {
    Write-Host $_.Exception.Message
  }
}
