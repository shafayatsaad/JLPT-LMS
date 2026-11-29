$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$supabaseCli = Join-Path $projectRoot "node_modules/.bin/supabase.cmd"
$databaseContainer = "supabase_db_JLPT_LMS"
$confirmationPhrase = "DELETE ALL LOCAL DEMO DATA"

if (-not (Test-Path -LiteralPath $supabaseCli)) {
  throw "Supabase CLI is not installed. Run npm ci first."
}

Push-Location $projectRoot
try {
  $statusOutput = & $supabaseCli status --output json 2>$null
  if ($LASTEXITCODE -ne 0) { throw "Could not verify the local Supabase stack. No data was changed." }
  $localStatus = ($statusOutput -join "`n") | ConvertFrom-Json

  foreach ($endpointName in @("API_URL", "DB_URL")) {
    $endpoint = [System.Uri]::new([string]$localStatus.$endpointName)
    $expectedPort = if ($endpointName -eq "API_URL") { 54321 } else { 54322 }
    if ($endpoint.Host -notin @("localhost", "127.0.0.1", "::1") -or $endpoint.Port -ne $expectedPort) {
      throw "Refusing to continue because $endpointName is not the expected Docker-local endpoint. No data was changed."
    }
  }

  $databaseRunning = & docker ps --filter "name=^/$databaseContainer$" --filter "status=running" --format "{{.ID}}"
  if (-not $databaseRunning) { throw "The Docker-local database is not running. No data was changed." }

  $bucketOutput = & docker exec $databaseContainer psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc "select id from storage.buckets order by id"
  if ($LASTEXITCODE -ne 0) { throw "Could not list local storage buckets. No data was changed." }
  $buckets = @($bucketOutput | Where-Object { $_ -match '^[a-z0-9_-]{1,100}$' })

  Write-Host "This will permanently clear every local learner, staff, payment, entitlement, exam attempt, question, source packet, and uploaded storage file."
  Write-Host "It will keep the migrations and recreate the empty database schema. Hosted services and project files will not be changed."
  Write-Host "Type exactly: $confirmationPhrase"
  $confirmation = Read-Host "Confirm local demo reset"
  if ($confirmation -cne $confirmationPhrase) {
    Write-Host "Cancelled. No data was changed."
    exit 0
  }

  foreach ($bucket in $buckets) {
    Write-Host "Removing local uploads from bucket '$bucket'..."
    & $supabaseCli storage rm --recursive --yes "ss:///$bucket"
    if ($LASTEXITCODE -ne 0) { throw "Storage cleanup failed for '$bucket'. Database reset was stopped." }
  }

  Write-Host "Resetting the Docker-local database and applying migrations without demo seeds..."
  & $supabaseCli db reset --no-seed
  if ($LASTEXITCODE -ne 0) { throw "The local database reset did not finish. Inspect Docker and Supabase logs before retrying." }

  Write-Host "Local demo data and uploads have been cleared. The migrated schema is ready for real launch configuration and production content."
}
finally {
  Pop-Location
}
