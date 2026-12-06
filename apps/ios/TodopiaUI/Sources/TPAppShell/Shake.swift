// Shake to undo (the iOS idiom of the web's ⌘Z; no Kotlin counterpart: a phone running Android has no such gesture).
// Motion events go to the first responder and up its chain to the window; SwiftUI's windows are not ours to subclass,
// so every window reports a shake that nothing before it handled (a text field undoes its own typing first) as
// `ShakeGesture.notification`, which the shell's undo surface answers with the system's "Undo <action>" question.
import TPComponents
import UIKit

extension UIWindow {
    override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake { NotificationCenter.default.post(name: ShakeGesture.notification, object: self) }
        super.motionEnded(motion, with: event)
    }
}
