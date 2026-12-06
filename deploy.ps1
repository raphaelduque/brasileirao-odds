param(
    [Parameter(Mandatory)] [string] $Profile,
    [Parameter(Mandatory)] [string] $Region,
    [string] $AwsCli = 'aws',
    [string] $StackName = 'brasileirao-odds'
)

$ErrorActionPreference = 'Stop'
$awsOptions = @('--profile', $Profile, '--region', $Region, '--no-cli-pager')
$templatePath = Join-Path $PSScriptRoot 'pipeline.yaml'
$scriptPath = Join-Path $PSScriptRoot 'ingest.py'

function Invoke-Aws {
    & $AwsCli @args @awsOptions
    if ($LASTEXITCODE -ne 0) {
        throw "AWS CLI exited with status $LASTEXITCODE while running $($args[0..1] -join ' ')."
    }
}

function Read-StackOutputs {
    $stack = Invoke-Aws cloudformation describe-stacks --stack-name $StackName --output json |
        ConvertFrom-Json
    $outputs = @{}
    foreach ($output in $stack.Stacks[0].Outputs) {
        $outputs[$output.OutputKey] = $output.OutputValue
    }
    return $outputs
}

function Wait-Workflow {
    param([string] $Arn)
    $execution = Invoke-Aws stepfunctions start-execution --state-machine-arn $Arn --query executionArn --output text
    Write-Host "Workflow execution: $execution"
    $deadline = (Get-Date).AddMinutes(18)
    do {
        $run = Invoke-Aws stepfunctions describe-execution --execution-arn $execution --output json |
            ConvertFrom-Json
        if ($run.status -eq 'SUCCEEDED') { return }
        if ($run.status -ne 'RUNNING') {
            throw "Workflow $($run.status): $($run.error) $($run.cause)"
        }
        Start-Sleep -Seconds 12
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for $execution."
}

function Invoke-AthenaQuery {
    param([string] $Sql, [hashtable] $Outputs)
    $queryArgs = @('--work-group', $Outputs.WorkGroup, '--query-execution-context',
        "Database=$($Outputs.Database)", '--query-string', $Sql,
        '--query', 'QueryExecutionId', '--output', 'text')
    $query = Invoke-Aws athena start-query-execution @queryArgs
    $deadline = (Get-Date).AddMinutes(5)
    do {
        $status = Invoke-Aws athena get-query-execution --query-execution-id $query --query QueryExecution.Status --output json |
            ConvertFrom-Json
        if ($status.State -eq 'SUCCEEDED') { return $query }
        if ($status.State -in @('FAILED', 'CANCELLED')) {
            throw "Athena query $query failed: $($status.StateChangeReason)"
        }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for Athena query $query."
}

Invoke-Aws cloudformation validate-template --template-body "file://$templatePath" --query Description --output text
$stackArgs = @('--stack-name', $StackName, '--template-file', $templatePath,
    '--capabilities', 'CAPABILITY_IAM', '--no-fail-on-empty-changeset')
$stackFilter = "StackSummaries[?StackName=='$StackName' && StackStatus!='DELETE_COMPLETE'].StackStatus"
$existing = Invoke-Aws cloudformation list-stacks --query $stackFilter --output text
if (-not $existing -or $existing -eq 'REVIEW_IN_PROGRESS') {
    Invoke-Aws cloudformation deploy @stackArgs
}
$outputs = Read-StackOutputs
$hash = (Get-FileHash -LiteralPath $scriptPath -Algorithm SHA256).Hash.ToLowerInvariant()
$scriptKey = "code/$hash/ingest.py"
$null = Invoke-Aws s3api put-object --bucket $outputs.Bucket --key $scriptKey --body $scriptPath
Invoke-Aws cloudformation deploy @stackArgs --parameter-overrides "ScriptKey=$scriptKey" 'WeeklySchedule=DISABLED'
$outputs = Read-StackOutputs
Wait-Workflow -Arn $outputs.WorkflowArn

foreach ($file in @('team_matches.sql', 'rankings.sql')) {
    $sql = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot $file)
    $null = Invoke-AthenaQuery -Sql $sql -Outputs $outputs
}
$countSql = @'
WITH fixtures AS (
    SELECT season, count(*) AS games, count(DISTINCT ROW(home_team, away_team)) AS unique_games
    FROM matches WHERE season BETWEEN 2023 AND 2025 GROUP BY season
), details AS (
    SELECT season, count(*) AS team_rows FROM team_matches GROUP BY season
), clubs AS (
    SELECT season, count(*) AS clubs FROM rankings WHERE venue = 'geral' GROUP BY season
)
SELECT f.season, f.games, f.unique_games, d.team_rows, c.clubs
FROM fixtures f JOIN details d ON f.season = d.season JOIN clubs c ON f.season = c.season
ORDER BY f.season
'@
$check = Invoke-AthenaQuery -Sql $countSql -Outputs $outputs
$rows = Invoke-Aws athena get-query-results --query-execution-id $check --output json | ConvertFrom-Json
$actual = ($rows.ResultSet.Rows | ForEach-Object { $_.Data.VarCharValue }) -join ','
$expected = 'season,games,unique_games,team_rows,clubs,2023,380,380,760,20,2024,380,380,760,20,2025,380,380,760,20'
if ($actual -ne $expected) {
    throw "Unexpected season counts from Athena: $actual"
}
Write-Host "Athena verification: $actual"
$before = Invoke-Aws s3api head-object --bucket $outputs.Bucket --key silver/matches/matches.parquet --output json |
    ConvertFrom-Json
Wait-Workflow -Arn $outputs.WorkflowArn
$after = Invoke-Aws s3api head-object --bucket $outputs.Bucket --key silver/matches/matches.parquet --output json |
    ConvertFrom-Json
if ($before.Metadata.sha256 -eq $after.Metadata.sha256 -and $before.VersionId -ne $after.VersionId) {
    throw 'An unchanged CSV produced a new Parquet version.'
}
Write-Host "Repeat import verified. Parquet version unchanged: $($before.VersionId -eq $after.VersionId)"

Invoke-Aws cloudformation deploy @stackArgs --parameter-overrides "ScriptKey=$scriptKey" 'WeeklySchedule=ENABLED'
Invoke-Aws scheduler get-schedule --name $StackName --query '{State:State,Schedule:ScheduleExpression,Timezone:ScheduleExpressionTimezone}' --output json
$outputs | ConvertTo-Json
