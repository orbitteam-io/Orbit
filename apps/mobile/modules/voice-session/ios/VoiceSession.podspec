# What a voice take needs from the audio session (ADR 0100): a local Expo module, linked by `expo prebuild` from
# apps/mobile/modules.
Pod::Spec.new do |s|
  s.name           = 'VoiceSession'
  s.version        = '1.0.0'
  s.summary        = 'Haptics and the start sound while a voice message records.'
  s.description    = s.summary
  s.license        = 'PolyForm-Noncommercial-1.0.0'
  s.author         = 'Orbit'
  s.homepage       = 'https://orbitteam.io'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/orbitteam-io/Orbit.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
