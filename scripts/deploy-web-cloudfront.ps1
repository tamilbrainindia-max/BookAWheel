param(
  [string]$Profile = "bookawheel",
  [string]$Region = "ap-southeast-2",
  [string]$Bucket = "bookawheel-web-038740786516",
  [string]$DistributionId = "E1FZU13FYZ65S9"
)

$ErrorActionPreference = "Stop"
$env:NODE_OPTIONS = "--use-system-ca"
$aws = "$env:LOCALAPPDATA\Programs\Amazon\AWSCLIV2\aws.exe"
if (-not (Test-Path $aws)) { $aws = "aws" }

Write-Host "[1/4] Building Next.js Website (apps/web)..." -ForegroundColor Cyan
Push-Location "d:\bookawheel\apps\web"
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Write-Host "[2/4] Building Admin Panel (apps/admin-web)..." -ForegroundColor Cyan
Push-Location "d:\bookawheel\apps\admin-web"
$env:VITE_API_URL = "https://api.bookawheel.com"
npx vite build --base=/admin/
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Write-Host "[3/4] Syncing Website & Admin Panel to S3 ($Bucket)..." -ForegroundColor Cyan
& $aws s3 sync "d:\bookawheel\apps\web\out" "s3://$Bucket/" --delete --exclude "admin/*" --profile $Profile --region $Region
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $aws s3 sync "d:\bookawheel\apps\admin-web\dist" "s3://$Bucket/admin/" --delete --profile $Profile --region $Region
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[4/4] Creating CloudFront Cache Invalidation ($DistributionId)..." -ForegroundColor Cyan
& $aws cloudfront create-invalidation --distribution-id $DistributionId --paths "/*" --profile $Profile --region us-east-1 --query "Invalidation.{Id:Id,Status:Status,CreateTime:CreateTime}" --output table
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Done! Website & Admin Panel synced to S3 and CloudFront cache invalidated." -ForegroundColor Green
