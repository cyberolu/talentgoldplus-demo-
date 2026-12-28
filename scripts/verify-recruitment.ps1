# From any directory, using Node 22, npm and Java 21. No Firebase login needed.
$ErrorActionPreference = 'Stop'
function Assert-Exit([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit $LASTEXITCODE)" }
}
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    Push-Location 'functions'
    try {
        npm.cmd ci --ignore-scripts --no-audit --no-fund
        Assert-Exit 'Install locked dependencies'
        npm.cmd run build
        Assert-Exit 'TypeScript build'
        node --test test/recruitment-unit.cjs test/recruitment-browser.cjs
        Assert-Exit 'Unit and browser contract tests'
    } finally {
        Pop-Location
    }
    $tests = 'node --test --test-concurrency=1 functions/test/recruitment-emulator.cjs functions/test/recruitment-storage.cjs'
    npx.cmd --yes firebase-tools@14.27.0 emulators:exec --project demo-tgp-rec --only 'auth,firestore,storage' $tests
    Assert-Exit 'Firebase emulator tests'
    Write-Host 'TGP-REC-03 verification passed.'
} finally {
    Pop-Location
}
