param(
    [string]$Output = 'android/out/saebyeokiseul-android.apk',
    [int]$VersionCode = 2,
    [string]$VersionName = '1.1.0'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$env:JAVA_HOME -or !$env:ANDROID_HOME) { throw 'Set JAVA_HOME and ANDROID_HOME.' }
if (!$env:SAEBYEOKISEUL_KEYSTORE -or !$env:SAEBYEOKISEUL_KEY_PASSWORD) { throw 'Set the release keystore path and password.' }
$project = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$jar = Join-Path $env:ANDROID_HOME 'platforms/android-35/android.jar'
$build = Join-Path $PSScriptRoot 'out'
$classes = Join-Path $build 'classes'
$resources = Join-Path $build 'resources.zip'
$intermediate = Join-Path $build 'resources.apk'
$aligned = Join-Path $build 'aligned.apk'
$dex = Join-Path $build 'classes.dex'
$outputFile = [IO.Path]::GetFullPath($Output, $project)
New-Item -ItemType Directory -Force -Path $classes,(Split-Path -Parent $outputFile) | Out-Null

Write-Output 'Compile Java and resources'
& "$tools/aapt2.exe" compile --dir "$PSScriptRoot/res" -o $resources
& "$tools/aapt2.exe" link -I $jar --manifest "$PSScriptRoot/AndroidManifest.xml" --version-code $VersionCode --version-name $VersionName -o $intermediate $resources
$javaSources = (Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.java').FullName
& "$env:JAVA_HOME/bin/javac.exe" --release 8 -encoding UTF-8 -classpath $jar -d $classes @javaSources
$classfiles = (Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class').FullName
& "$tools/d8.bat" --lib $jar --min-api 26 --output $build @classfiles
Push-Location $build
try { & "$env:JAVA_HOME/bin/jar.exe" uf $intermediate 'classes.dex' }
finally { Pop-Location }
& "$tools/zipalign.exe" -f 4 $intermediate $aligned

Write-Output 'Sign and verify APK'
& "$tools/apksigner.bat" sign --ks $env:SAEBYEOKISEUL_KEYSTORE --ks-key-alias saebyeokiseul --ks-pass 'env:SAEBYEOKISEUL_KEY_PASSWORD' --out $outputFile $aligned
& "$tools/apksigner.bat" verify --verbose --print-certs $outputFile
& "$tools/aapt2.exe" dump badging $outputFile | Select-String -Pattern '^(package:|sdkVersion:|targetSdkVersion:|application-label:|launchable-activity:)'
Get-FileHash -LiteralPath $outputFile -Algorithm SHA256
