// Sanity checks that can run without a Mac: the synced iOS project must contain the web bundle,
// the Capacitor config and the privacy strings iOS requires before motion/camera can be used.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
const must = (cond, msg) => { if (!cond) { console.error('✗', msg); process.exitCode = 1 } else console.log('✓', msg) }
const plist = readFileSync('ios/App/App/Info.plist', 'utf8')
for (const k of ['NSMotionUsageDescription', 'NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription']) must(plist.includes(k), `Info.plist has ${k}`)
must(!plist.includes('UIInterfaceOrientationLandscapeLeft</string>\n\t</array>\n\t<key>UISupportedInterfaceOrientations~ipad'), 'iPhone orientation locked to portrait')
must(existsSync('ios/App/App/public/index.html'), 'web bundle synced into ios/App/App/public')
must(readdirSync('ios/App/App/public/assets').some((f) => f.endsWith('.js')), 'JS bundle present')
const cfg = JSON.parse(readFileSync('ios/App/App/capacitor.config.json', 'utf8'))
must(cfg.appId === 'org.nphcompanion.app' && cfg.webDir === 'dist', `capacitor.config.json appId=${cfg.appId}`)
must(existsSync('ios/App/App.xcodeproj/project.pbxproj'), 'Xcode project present')
must(existsSync('ios/App/CapApp-SPM/Package.swift'), 'Swift Package manifest for Capacitor plugins present')
const html = readFileSync('ios/App/App/public/index.html', 'utf8')
must(html.includes('viewport-fit=cover'), 'viewport-fit=cover kept (safe-area CSS depends on it)')

// Native motion plugin wiring
const pbx = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8')
for (const f of ['NativeMotionPlugin.swift', 'MainViewController.swift']) {
  must(existsSync(`ios/App/App/${f}`), `${f} present`)
  must(pbx.includes(`${f} in Sources`), `${f} compiled by the App target (pbxproj)`)
}
must(readFileSync('ios/App/App/Base.lproj/Main.storyboard', 'utf8').includes('customClass="MainViewController"'), 'Main.storyboard uses MainViewController')
must(readFileSync('ios/App/App/SceneDelegate.swift', 'utf8').includes('rootViewController = MainViewController()'), 'SceneDelegate instantiates MainViewController (this is what actually registers NativeMotion at runtime)')

// UI smoke test target + shared scheme used by CI
must(existsSync('ios/App/AppUITests/SmokeTests.swift'), 'AppUITests/SmokeTests.swift present')
must(pbx.includes('SmokeTests.swift in Sources') && pbx.includes('com.apple.product-type.bundle.ui-testing'), 'AppUITests target in pbxproj')
const scheme = readFileSync('ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme', 'utf8')
must(scheme.includes('BlueprintName = "AppUITests"'), 'shared scheme App includes AppUITests in Build/Test actions')
