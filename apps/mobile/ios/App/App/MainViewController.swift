import UIKit
import Capacitor

/**
 * Registers the local `NowPlaying` plugin so it is available to the bundled web app
 * without adding a CocoaPods dependency.
 */
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NowPlayingPlugin())
    }
}
