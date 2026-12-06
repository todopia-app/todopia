// When this process started, from the kernel's record: the origin of the cold-start measurements (the shell's
// `startup` signposts measure from here to "store hydrated"; no code of ours runs that early).
public import Foundation
import Darwin

public nonisolated enum ProcessLaunch {
    /// The process's start time (`kinfo_proc.kp_proc.p_starttime`), or nil when `sysctl` refuses.
    public static let date: Date? = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0, size > 0 else { return nil }
        let start = info.kp_proc.p_un.__p_starttime
        return Date(timeIntervalSince1970: TimeInterval(start.tv_sec) + TimeInterval(start.tv_usec) / 1_000_000)
    }()

    /// Milliseconds from the process's start to `now`, or nil when the start is unknown.
    public static func millisecondsSinceLaunch(now: Date = Date()) -> Int? {
        guard let date else { return nil }
        return Int((now.timeIntervalSince(date) * 1000).rounded())
    }
}
