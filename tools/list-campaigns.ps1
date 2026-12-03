# Lists the campaigns, ad sets and ads in a Meta ad account, read straight
# from the Marketing API, as proof of what exists on Meta.
# Read-only: it only sends GET requests to graph.facebook.com.
# The token is read from the clipboard; it is not saved, and the clipboard
# is cleared afterwards.
#
# Run:  powershell -ExecutionPolicy Bypass -File tools\list-campaigns.ps1 -AdAccount act_<your ad account id>

param([Parameter(Mandatory = $true)][string]$AdAccount, [string]$Version = "v27.0")

Read-Host "Copy the Meta token (Ctrl+C), then press Enter here" | Out-Null
$token = "$(Get-Clipboard -Raw)".Trim()
if ($token -notmatch '^EAA[A-Za-z0-9]{20,}$') {
    Write-Host "The clipboard does not contain a Meta token (it should start with EAA). Copy it and run the script again." -ForegroundColor Red
    exit 1
}
Set-Clipboard -Value " "
$headers = @{ Authorization = "Bearer $token" }
$base = "https://graph.facebook.com/$Version"

function Show-Edge($label, $edge, $fields, $columns) {
    Write-Host ""
    Write-Host "== $label" -ForegroundColor Cyan
    try {
        $r = Invoke-RestMethod -Uri "$base/$AdAccount/$edge`?fields=$fields&limit=100" -Headers $headers
        if ($r.data -and $r.data.Count) { $r.data | Format-Table $columns -AutoSize -Wrap | Out-String -Width 250 | Write-Host }
        else { Write-Host "  (none)" }
    } catch {
        Write-Host "  error: $($_.ErrorDetails.Message)" -ForegroundColor Yellow
    }
}

try {
    $acct = Invoke-RestMethod -Uri "$base/$AdAccount`?fields=name,account_id,currency,timezone_name" -Headers $headers
    Write-Host "Ad account: $($acct.name) (act_$($acct.account_id)), $($acct.currency), $($acct.timezone_name)" -ForegroundColor Green
} catch {
    Write-Host "Ad account error: $($_.ErrorDetails.Message)" -ForegroundColor Yellow
}

Show-Edge "Campaigns" "campaigns" "id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time" `
    @('id', 'name', 'objective', 'effective_status', 'daily_budget', 'created_time')
Show-Edge "Ad sets" "adsets" "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,created_time" `
    @('id', 'name', 'campaign_id', 'effective_status', 'daily_budget', 'optimization_goal')
Show-Edge "Ads" "ads" "id,name,adset_id,campaign_id,status,effective_status,creative{id},created_time" `
    @('id', 'name', 'adset_id', 'effective_status', @{ n = 'creative_id'; e = { $_.creative.id } })

Remove-Variable token, headers
Write-Host "`nBudgets are in minor units (INR paise: 50000 = Rs 500). Compare these IDs with the Campaigns sheet."
