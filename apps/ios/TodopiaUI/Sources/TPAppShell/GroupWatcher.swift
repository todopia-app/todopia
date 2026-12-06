// No Kotlin counterpart (Android's capture and widget receivers run in the app's process, which calls the drain
// itself): while the app is on screen, a widget, Siri, Shortcuts or a Control (other processes) may append to the App
// Group queues; this tells the shell to drain them.
//
// Why a directory watch and not a Darwin notification: it needs nothing of the appenders (the widget extension, the
// App Intents and the reminders' responder write the queues through TPShared and stay as they are), and it cannot be
// missed by an appender that forgets to post. The queues' files are created by the first append after a drain (the
// drain renames the file away and deletes it), which changes the directory; an append to a file a kept batch left
// behind changes only the file, and is drained with the batch on the next drain (activation, refresh, or the next
// directory change). Our own drains and snapshot writes change the directory too: the drain they cause finds nothing
// and changes nothing, so it settles after one round. Events are coalesced over `debounceMs`.
import Foundation
import TPCore
import TPSync

/// Watches one directory for entries added, removed or renamed (a kqueue vnode source on the main queue) and calls
/// `onChange` once per burst. Holds no lock and no open file but the event-only descriptor, so a suspended app holding
/// it is not killed (`0xdead10cc` is about locks). Started on activation, stopped when the app leaves the screen.
@MainActor
final class GroupWatcher {
    static let debounceMs: Int64 = 250

    private let directory: URL
    private let scheduler: any SyncScheduler
    private let onChange: @MainActor () -> Void
    private var source: (any DispatchSourceFileSystemObject)?
    private var pending: (any ScheduledAction)?

    init(directory: URL, scheduler: any SyncScheduler, onChange: @escaping @MainActor () -> Void) {
        self.directory = directory
        self.scheduler = scheduler
        self.onChange = onChange
    }

    var isWatching: Bool { source != nil }

    func start() {
        guard source == nil else { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            Faults.report(area: "shell.watch", error: error)
            return
        }
        let fd = open(directory.path, O_EVTONLY | O_CLOEXEC)
        guard fd >= 0 else {
            Faults.report(area: "shell.watch", error: POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO))
            return
        }
        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: fd, eventMask: [.write, .rename, .delete, .link], queue: .main
        )
        source.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.changed() }
        }
        source.setCancelHandler { close(fd) }
        source.resume()
        self.source = source
    }

    func stop() {
        pending?.cancel()
        pending = nil
        source?.cancel()
        source = nil
    }

    private func changed() {
        pending?.cancel()
        pending = scheduler.schedule(afterMs: Self.debounceMs) { [weak self] in
            guard let self, self.source != nil else { return }
            self.pending = nil
            self.onChange()
        }
    }
}
