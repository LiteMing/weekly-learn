param(
  [switch]$Force,
  [ValidateSet('english-start','english-pronunciation')]
  [string]$Column = 'english-start'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$projectRoot = Split-Path -Parent $PSScriptRoot
$outputDirectory = Join-Path $projectRoot "public/media/columns/$Column/v1"
$scratchDirectory = Join-Path $projectRoot 'artifacts/column-audio'
New-Item -ItemType Directory -Force -Path $outputDirectory,$scratchDirectory | Out-Null
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $synth.SelectVoice('Microsoft Zira Desktop')
  $synth.Rate = -1
  $clips = @{}
  if ($Column -eq 'english-pronunciation') {
    Push-Location -LiteralPath $projectRoot
    try {
      $manifest = & node --input-type=module -e "import { pronunciationAudio } from './scripts/pronunciation-content.mjs'; process.stdout.write(JSON.stringify(pronunciationAudio));"
      if ($LASTEXITCODE -ne 0) { throw 'Could not load pronunciation audio manifest' }
      $clips = $manifest | ConvertFrom-Json -AsHashtable
    } finally { Pop-Location }
  } else {
    $sounds = @{ m='m'; a='&#230;'; t='t'; s='s'; p='p'; i='&#618;'; n='n' }
    foreach ($letter in $sounds.Keys) {
      $upper = $letter.ToUpperInvariant()
      $clips["name-$letter"] = "<say-as interpret-as=`"characters`">$upper</say-as>"
      $clips["sound-$letter"] = "<phoneme alphabet=`"ipa`" ph=`"$($sounds[$letter])`">$letter</phoneme>"
    }
    foreach ($word in @('mat','Sam','map','sit','man','pin','am')) {
      $clips["word-$($word.ToLowerInvariant())"] = $word
    }
    $clips['word-i'] = 'I'
    $clips['sentence-i-am-sam'] = 'I am Sam.'
  }
  foreach ($name in ($clips.Keys | Sort-Object)) {
    $destination = Join-Path $outputDirectory "$name.mp3"
    if ((Test-Path -LiteralPath $destination) -and -not $Force) { continue }
    $wave = Join-Path $scratchDirectory "$name.wav"
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
    $synth.SetOutputToWaveFile($wave,$format)
    $synth.SpeakSsml("<speak version=`"1.0`" xmlns=`"http://www.w3.org/2001/10/synthesis`" xml:lang=`"en-US`">$($clips[$name])</speak>")
    $synth.SetOutputToNull()
    & ffmpeg -hide_banner -loglevel error -y -i $wave -codec:a libmp3lame -q:a 4 $destination
    if ($LASTEXITCODE -ne 0) { throw "Audio encoding failed: $name" }
    Write-Output "Generated $name.mp3"
  }
} finally { $synth.Dispose() }
