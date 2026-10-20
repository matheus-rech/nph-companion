import UIKit
import Capacitor

/// Hosts the web app and registers the app-local plugins (plugins that live in this target rather
/// than in an npm package must be registered here, see Capacitor docs "Custom native code").
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeMotionPlugin())
    }
}
