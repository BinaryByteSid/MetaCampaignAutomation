# Lists the Facebook Pages a Meta access token can use for ads.
# Read-only: it only sends GET requests to graph.facebook.com.
# The token is read from the clipboard (some terminals paste only one
# character into hidden prompts); it is not saved, and the clipboard is
# cleared afterwards.
#
# Run:  powershell -ExecutionPolicy Bypass -File tools\find-pages.ps1 -AdAccount act_<your ad account id>

param([Parameter(Mandatory = $true)][string]$AdAccount, [string]$Version = "v27.0")

Read-Host "Copy the Meta token (Ctrl+C), then press Enter here" | Out-Null
$token = "$(Get-Clipboard -Raw)".Trim()
if ($token -notmatch '^EAA[A-Za-z0-9]{20,}$') {
    Write-Host "The clipboard does not contain a Meta token (it should start with EAA). Copy it and run the script again." -ForegroundColor Red
    exit 1
}
Set-Clipboard -Value " "
$secure = $null
$headers = @{ Authorization = "Bearer $token" }
$base = "https://graph.facebook.com/$Version"

function Show-Pages($label, $path) {
    Write-Host ""
    Write-Host "== $label" -ForegroundColor Cyan
    try {
        $r = Invoke-RestMethod -Uri "$base/$path" -Headers $headers
        if ($r.data -and $r.data.Count) { $r.data | Format-Table id, name -AutoSize | Out-String | Write-Host }
        else { Write-Host "  (no pages)" }
    } catch {
        Write-Host "  error: $($_.ErrorDetails.Message)" -ForegroundColor Yellow
    }
}

Show-Pages "Pages this ad account can promote" "$AdAccount/promote_pages?fields=id,name"
Show-Pages "Pages the token's user manages" "me/accounts?fields=id,name"

try {
    $biz = (Invoke-RestMethod -Uri "$base/$AdAccount`?fields=business" -Headers $headers).business
    if ($biz) { Show-Pages "Pages owned by business $($biz.name) ($($biz.id))" "$($biz.id)/owned_pages?fields=id,name" }
    else { Write-Host "`n== Ad account has no business owner field" }
} catch {
    Write-Host "`n== Business pages`n  error: $($_.ErrorDetails.Message)" -ForegroundColor Yellow
}

Show-Pages "Pixels (datasets) on this ad account" "$AdAccount/adspixels?fields=id,name"

Remove-Variable token, headers, secure
Write-Host "`nDone. Copy a Page id into Configure API Credentials -> Facebook Page ID (and a Pixel id into Pixel ID)."
