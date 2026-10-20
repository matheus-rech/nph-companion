import Foundation
import Capacitor
import CoreMotion
import UIKit

/// NativeMotion — gait (TUG) recording that survives the display going dark.
///
/// Why this exists: in Safari and in WKWebView alike, JavaScript is suspended as soon as the device
/// locks, so a `devicemotion` recording stops the moment the screen turns off in the pocket.
/// This plugin moves the recording out of JavaScript:
///
/// 1. **Foreground, display blanked by the proximity sensor.** While recording we enable proximity
///    monitoring and disable the idle timer. In a trouser pocket the proximity sensor blanks the
///    display (exactly like during a phone call) but the app stays *active*: CoreMotion keeps
///    delivering at 100 Hz, touches are impossible, and the battery is not wasted on the screen.
///    Samples are buffered natively, so even a throttled web view loses nothing.
/// 2. **Safety net if the app is suspended anyway** (examiner presses the side button): the motion
///    coprocessor's `CMSensorRecorder` is asked to record the accelerometer for the whole window.
///    It works while the app is suspended, at 50 Hz, accelerometer only. On `stop()` both streams
///    are returned; the JavaScript side fills any gap in the live stream from the recorder and flags
///    the result as accelerometer-only for that interval (turn detection degrades without the gyro).
///
/// Output follows the DOM `DeviceMotionEvent` convention the analysis already expects:
/// `accelerationIncludingGravity` in m/s² (sign opposite to CoreMotion's g-units) and
/// `rotationRate` in deg/s (x=beta, y=gamma, z=alpha), timestamps in seconds from `start()`.
/// CMSensorDataList only offers Objective-C fast enumeration; give it a Swift `Sequence` so the
/// recorded samples can be iterated with `for case let … as CMRecordedAccelerometerData`.
extension CMSensorDataList: Sequence {
    public typealias Iterator = NSFastEnumerationIterator
    public func makeIterator() -> NSFastEnumerationIterator { NSFastEnumerationIterator(self) }
}

@objc(NativeMotionPlugin)
public class NativeMotionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeMotionPlugin"
    public let jsName = "NativeMotion"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private static let g = 9.80665
    private static let rad2deg = 180.0 / Double.pi

    private let motion = CMMotionManager()
    private let recorder = CMSensorRecorder()
    private let queue: OperationQueue = {
        let q = OperationQueue()
        q.name = "org.nphcompanion.motion"
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .userInitiated
        return q
    }()
    private let lock = NSLock()

    // live buffer, one row per sample: [t, ax, ay, az, gx, gy, gz]
    private var live: [[Double]] = []
    private var recording = false
    private var t0Uptime: TimeInterval = 0
    private var t0Date = Date()
    private var maxSeconds: Double = 180
    private var backgroundEntries = 0
    private var backgroundSeconds: Double = 0
    private var backgroundSince: Date?
    private var idleTimerWasDisabled = false
    private var proximityWasEnabled = false

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    // MARK: - Capacitor methods

    @objc func isAvailable(_ call: CAPPluginCall) {
        call.resolve([
            "deviceMotion": motion.isDeviceMotionAvailable,
            "backgroundRecorder": CMSensorRecorder.isAccelerometerRecordingAvailable(),
            "recorderAuthorization": Self.authorizationString(CMSensorRecorder.authorizationStatus()),
            "platform": "ios",
        ])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard motion.isDeviceMotionAvailable else {
            call.reject("Device motion is not available on this device")
            return
        }
        let hz = min(max(call.getDouble("hz") ?? 100, 20), 200)
        maxSeconds = min(max(call.getDouble("maxSeconds") ?? 180, 10), 900)

        lock.lock()
        live.removeAll(keepingCapacity: true)
        live.reserveCapacity(Int(hz * maxSeconds))
        backgroundEntries = 0
        backgroundSeconds = 0
        backgroundSince = nil
        recording = true
        t0Uptime = ProcessInfo.processInfo.systemUptime
        t0Date = Date()
        lock.unlock()

        DispatchQueue.main.async {
            self.idleTimerWasDisabled = UIApplication.shared.isIdleTimerDisabled
            UIApplication.shared.isIdleTimerDisabled = true            // never auto-lock while recording
            self.proximityWasEnabled = UIDevice.current.isProximityMonitoringEnabled
            UIDevice.current.isProximityMonitoringEnabled = true       // blank the display in the pocket, stay active
        }

        let recorderOn = CMSensorRecorder.isAccelerometerRecordingAvailable()
        if recorderOn {
            // Background safety net (accelerometer only). Asks for Motion & Fitness permission the first time.
            recorder.recordAccelerometer(forDuration: maxSeconds + 10)
        }

        motion.deviceMotionUpdateInterval = 1.0 / hz
        motion.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: queue) { [weak self] dm, _ in
            guard let self = self, let dm = dm else { return }
            self.lock.lock()
            defer { self.lock.unlock() }
            guard self.recording else { return }
            let t = dm.timestamp - self.t0Uptime
            if t < 0 { return }
            // DOM convention (see WebKit DeviceMotion): accelerationIncludingGravity = -(user + gravity) * g
            let ax = -(dm.userAcceleration.x + dm.gravity.x) * Self.g
            let ay = -(dm.userAcceleration.y + dm.gravity.y) * Self.g
            let az = -(dm.userAcceleration.z + dm.gravity.z) * Self.g
            let gx = dm.rotationRate.x * Self.rad2deg   // beta
            let gy = dm.rotationRate.y * Self.rad2deg   // gamma
            let gz = dm.rotationRate.z * Self.rad2deg   // alpha
            self.live.append([t, ax, ay, az, gx, gy, gz])
            if t > self.maxSeconds { self.recording = false; self.motion.stopDeviceMotionUpdates() }
        }

        call.resolve([
            "startedAt": t0Date.timeIntervalSince1970 * 1000,
            "hz": hz,
            "backgroundRecorder": recorderOn,
            "proximityAvailable": UIDevice.current.isProximityMonitoringEnabled,
        ])
    }

    @objc func status(_ call: CAPPluginCall) {
        lock.lock()
        let n = live.count
        let last = live.last?[0] ?? 0
        let rec = recording
        let bg = backgroundEntries
        lock.unlock()
        call.resolve([
            "recording": rec,
            "count": n,
            "elapsed": ProcessInfo.processInfo.systemUptime - t0Uptime,
            "lastSampleT": last,
            "backgroundEntries": bg,
            "displayBlanked": UIDevice.current.proximityState,
        ])
    }

    @objc func stop(_ call: CAPPluginCall) {
        lock.lock()
        recording = false
        lock.unlock()
        motion.stopDeviceMotionUpdates()
        if let since = backgroundSince { backgroundSeconds += Date().timeIntervalSince(since); backgroundSince = nil }
        let endDate = Date()

        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = self.idleTimerWasDisabled
            UIDevice.current.isProximityMonitoringEnabled = self.proximityWasEnabled
        }

        lock.lock()
        let rows = live
        let bgEntries = backgroundEntries
        let bgSeconds = backgroundSeconds
        lock.unlock()

        // Decide whether the recorder is needed: any gap > 0.5 s in the live stream, or time in background.
        var maxGap = 0.0
        if rows.count > 1 { for i in 1..<rows.count { maxGap = max(maxGap, rows[i][0] - rows[i - 1][0]) } }
        let tail = rows.isEmpty ? 0 : (ProcessInfo.processInfo.systemUptime - t0Uptime) - rows[rows.count - 1][0]
        let needRecorder = bgEntries > 0 || maxGap > 0.5 || tail > 0.5 || rows.count < 40

        let startDate = t0Date
        let t0 = t0Uptime
        DispatchQueue.global(qos: .userInitiated).async {
            var recorded: [[Double]] = []
            var recorderNote = "not needed"
            if needRecorder && CMSensorRecorder.isAccelerometerRecordingAvailable() {
                // The coprocessor delivers data in batches; give it a moment after a suspension.
                var attempts = 0
                repeat {
                    recorded = self.fetchRecorded(from: startDate, to: endDate, t0Uptime: t0)
                    if !recorded.isEmpty && (recorded.last?[0] ?? 0) >= (rows.last?[0] ?? 0) - 1.0 { break }
                    attempts += 1
                    Thread.sleep(forTimeInterval: 1.5)
                } while attempts < 3
                recorderNote = recorded.isEmpty ? "no recorder data (permission denied or not yet available)" : "ok"
            } else if needRecorder {
                recorderNote = "recorder unavailable on this device"
            }
            call.resolve([
                "live": Self.columns(rows, gyro: true),
                "recorded": Self.columns(recorded, gyro: false),
                "backgroundEntries": bgEntries,
                "backgroundSeconds": bgSeconds,
                "maxGapSeconds": maxGap,
                "recorderNote": recorderNote,
                "hz": 1.0 / max(self.motion.deviceMotionUpdateInterval, 1e-3),
            ])
        }
    }

    // MARK: - Helpers

    @objc private func didEnterBackground() {
        lock.lock(); defer { lock.unlock() }
        guard recording else { return }
        backgroundEntries += 1
        backgroundSince = Date()
    }

    @objc private func willEnterForeground() {
        lock.lock(); defer { lock.unlock() }
        if let since = backgroundSince { backgroundSeconds += Date().timeIntervalSince(since); backgroundSince = nil }
    }

    /// Accelerometer-only samples recorded by the motion coprocessor (works while the app is suspended).
    private func fetchRecorded(from: Date, to: Date, t0Uptime: TimeInterval) -> [[Double]] {
        guard let list = recorder.accelerometerData(from: from, to: to) else { return [] }
        var out: [[Double]] = []
        for case let d as CMRecordedAccelerometerData in list {
            let t = d.timestamp - t0Uptime
            if t < 0 { continue }
            out.append([t, -d.acceleration.x * Self.g, -d.acceleration.y * Self.g, -d.acceleration.z * Self.g])
        }
        return out
    }

    /// Column-oriented payload (much cheaper to bridge than an array of dictionaries).
    private static func columns(_ rows: [[Double]], gyro: Bool) -> [String: Any] {
        var t: [Double] = [], ax: [Double] = [], ay: [Double] = [], az: [Double] = []
        var gx: [Double] = [], gy: [Double] = [], gz: [Double] = []
        t.reserveCapacity(rows.count); ax.reserveCapacity(rows.count); ay.reserveCapacity(rows.count); az.reserveCapacity(rows.count)
        for r in rows {
            t.append(r[0]); ax.append(r[1]); ay.append(r[2]); az.append(r[3])
            if gyro { gx.append(r[4]); gy.append(r[5]); gz.append(r[6]) }
        }
        var d: [String: Any] = ["t": t, "ax": ax, "ay": ay, "az": az]
        if gyro { d["gx"] = gx; d["gy"] = gy; d["gz"] = gz }
        return d
    }

    private static func authorizationString(_ s: CMAuthorizationStatus) -> String {
        switch s {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }
}
