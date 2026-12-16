param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Config', 'Start', 'Migrate', 'Test', 'Stop')]
  [string]$Action
)

$ErrorActionPreference = 'Stop'

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeFile = Join-Path $repositoryRoot 'docker-compose.test.yml'
$composeEnvFile = Join-Path $repositoryRoot 'docker-compose.test.env'
$instance = $env:STOCKFLOW_TEST_INSTANCE
$password = $env:STOCKFLOW_TEST_DB_PASSWORD
$confirmation = $env:STOCKFLOW_TEST_DATABASE_CONFIRM

if (-not $instance -or $instance -notmatch '^[a-z0-9][a-z0-9-]{3,39}$') {
  throw 'Set STOCKFLOW_TEST_INSTANCE to a unique lowercase test identifier.'
}
if (-not $password -or $password -notmatch '^[a-f0-9]{64}$') {
  throw 'STOCKFLOW_TEST_DB_PASSWORD must be a fresh 64-character lowercase hex value.'
}
if ($confirmation -ne 'I_ACCEPT_DISPOSABLE_STOCKFLOW_TEST_DB') {
  throw 'Explicit disposable test database confirmation is required.'
}
if (-not (Test-Path -LiteralPath $composeEnvFile -PathType Leaf)) {
  throw 'The explicit empty Compose env file is missing.'
}
$envFileContent = Get-Content -LiteralPath $composeEnvFile
if ($envFileContent | Where-Object { $_ -notmatch '^\s*(#.*)?$' }) {
  throw 'docker-compose.test.env must remain empty apart from comments.'
}

$projectName = "stockflow-test-$instance"
$containerName = "stockflow-test-db-$instance"
$volumeName = "stockflow-test-data-$instance"
$networkName = "${projectName}_test-network"
if ($projectName -eq 'stockflow' -or $volumeName -eq 'stockflow-db-data') {
  throw 'The test project and volume must not match production resource names.'
}

$composeArgs = @(
  '--env-file', $composeEnvFile,
  '--project-name', $projectName,
  '--file', $composeFile
)

function Invoke-TestCompose {
  param([string[]]$ComposeCommand)
  & docker compose @composeArgs @ComposeCommand
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose command failed (exit $LASTEXITCODE)."
  }
}

function Assert-TestDatabaseReady {
  if (-not $env:LOCALAPPDATA) {
    throw 'LOCALAPPDATA is required to verify the registered test instance.'
  }
  $registryPath = Join-Path (Join-Path $env:LOCALAPPDATA 'StockFlow') 'test-database-instances.txt'
  if (-not (Test-Path -LiteralPath $registryPath -PathType Leaf)) {
    throw 'The test instance registry is missing; start the instance with this wrapper first.'
  }
  $registeredInstances = @(Get-Content -LiteralPath $registryPath)
  if ($registeredInstances -notcontains $instance) {
    throw 'This test instance is not registered; start it with this wrapper first.'
  }

  $inspection = & docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $containerName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test database container; start it with this wrapper first.'
  }
  if ($inspection -cne 'running|healthy') {
    throw 'The registered test database is not healthy; refusing test operations.'
  }

  $containerLabelsJson = & docker inspect --format '{{json .Config.Labels}}' $containerName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test database ownership labels.'
  }
  $containerLabels = $containerLabelsJson | ConvertFrom-Json
  if (
    $containerLabels.'com.docker.compose.project' -cne $projectName -or
    $containerLabels.'com.docker.compose.service' -cne 'test-db'
  ) {
    throw 'The test database container does not belong to the expected Compose project.'
  }

  $attachedNetworks = & docker inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}}|{{end}}' $containerName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test database network attachment.'
  }
  if ($attachedNetworks -cne "$networkName|") {
    throw 'The test database is not attached exclusively to its instance network.'
  }

  $configuredPortBindings = & docker inspect --format '{{range .HostConfig.PortBindings}}{{if .}}configured{{end}}{{end}}' $containerName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test database configured port bindings.'
  }
  if ($configuredPortBindings) {
    throw 'The test database has a configured host port binding; refusing test operations.'
  }

  $publishedPorts = & docker inspect --format '{{range .NetworkSettings.Ports}}{{if .}}published{{end}}{{end}}' $containerName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test database published ports.'
  }
  if ($publishedPorts) {
    throw 'The test database has a published port; refusing test operations.'
  }

  $networkInternal = & docker network inspect --format '{{.Internal}}' $networkName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test network isolation.'
  }
  $networkLabelsJson = & docker network inspect --format '{{json .Labels}}' $networkName
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify the test network ownership labels.'
  }
  $networkLabels = $networkLabelsJson | ConvertFrom-Json
  if (
    $networkInternal -cne 'true' -or
    $networkLabels.'com.docker.compose.project' -cne $projectName
  ) {
    throw 'The test database network is not the expected internal project network.'
  }
}

if ($Action -eq 'Config') {
  Invoke-TestCompose -ComposeCommand @('--profile', 'test-runner', 'config', '--quiet')
  exit 0
}

if ($Action -eq 'Start') {
  if (-not $env:LOCALAPPDATA) {
    throw 'LOCALAPPDATA is required for the non-secret test instance registry.'
  }
  $null = & docker info --format '{{.ServerVersion}}' 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'Docker Engine is unavailable; refusing test database operations.'
  }

  $registryDirectory = Join-Path $env:LOCALAPPDATA 'StockFlow'
  $registryPath = Join-Path $registryDirectory 'test-database-instances.txt'
  New-Item -ItemType Directory -Path $registryDirectory -Force | Out-Null

  $containers = @(& docker ps -a --filter "label=com.docker.compose.project=$projectName" --format '{{.Names}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test Compose project has no existing containers.'
  }
  if ($containers.Count -gt 0) {
    throw 'This test project already has a container; choose a fresh instance ID.'
  }
  $matchingContainers = @(& docker ps -a --filter "name=^/$containerName$" --format '{{.Names}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test container name is unused.'
  }
  if ($matchingContainers -contains $containerName) {
    throw 'This test container name already exists; choose a fresh instance ID.'
  }

  $volumes = @(& docker volume ls --filter "label=com.docker.compose.project=$projectName" --format '{{.Name}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test Compose project has no existing volumes.'
  }
  $allVolumes = @(& docker volume ls --format '{{.Name}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test volume name is unused.'
  }
  if (($volumes.Count -gt 0) -or ($allVolumes -contains $volumeName)) {
    throw 'This test volume already exists; choose a fresh instance ID.'
  }

  $networks = @(& docker network ls --filter "label=com.docker.compose.project=$projectName" --format '{{.Name}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test Compose project has no existing networks.'
  }
  $allNetworks = @(& docker network ls --format '{{.Name}}')
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify that the test network name is unused.'
  }
  if (($networks.Count -gt 0) -or ($allNetworks -contains $networkName)) {
    throw 'This test network already exists; choose a fresh instance ID.'
  }

  Invoke-TestCompose -ComposeCommand @('config', '--quiet')

  if (-not (Test-Path -LiteralPath $registryPath -PathType Leaf)) {
    New-Item -ItemType File -Path $registryPath | Out-Null
  }
  $lock = $null
  try {
    $lock = [System.IO.File]::Open(
      $registryPath,
      [System.IO.FileMode]::OpenOrCreate,
      [System.IO.FileAccess]::ReadWrite,
      [System.IO.FileShare]::None
    )
    $reader = [System.IO.StreamReader]::new($lock, [System.Text.Encoding]::UTF8, $true, 1024, $true)
    $registeredInstances = $reader.ReadToEnd() -split '\r?\n'
    $reader.Dispose()
    if ($registeredInstances -contains $instance) {
      throw 'This test instance ID was already used; choose a fresh instance ID.'
    }

    $lock.Seek(0, [System.IO.SeekOrigin]::End) | Out-Null
    $entry = [System.Text.Encoding]::UTF8.GetBytes("$instance`n")
    $lock.Write($entry, 0, $entry.Length)
    $lock.Flush()
  } catch {
    if ($_.Exception -is [System.IO.IOException]) {
      throw 'Could not lock the test instance registry; another setup may be running.'
    }
    throw
  } finally {
    if ($lock) {
      $lock.Dispose()
    }
  }

  Invoke-TestCompose -ComposeCommand @('up', '--detach', '--wait')
  exit 0
}

if ($Action -eq 'Migrate' -or $Action -eq 'Test') {
  $null = & docker info --format '{{.ServerVersion}}' 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'Docker Engine is unavailable; refusing test database operations.'
  }
  Assert-TestDatabaseReady
  $runnerScript = if ($Action -eq 'Migrate') { 'db:migrate:test' } else { 'test:integration' }
  Invoke-TestCompose -ComposeCommand @(
    '--profile', 'test-runner', 'run', '--build', '--no-deps', '--rm',
    'test-runner', 'run', $runnerScript
  )
  exit 0
}

Write-Host "Cleanup target project: $projectName"
Write-Host "Cleanup target volume:  $volumeName"
$typedTarget = Read-Host "Type $projectName/$volumeName to remove only this test project and volume"
if ($typedTarget -cne "$projectName/$volumeName") {
  throw 'Cleanup confirmation did not match; no cleanup was run.'
}
Invoke-TestCompose -ComposeCommand @('down', '--volumes')
