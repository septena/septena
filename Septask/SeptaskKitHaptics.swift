#if os(macOS)
import AppKit

// MARK: - Trackpad haptics (docs/HAPTICS_SPEC.md §4)
//
// The Mac twin of `Haptics` for the AppKit shell. A Force Touch trackpad
// plays a feel only while a finger touches it, so these verbs belong ONLY at
// a trackpad gesture: a drag that snaps to a new drop target, the drop
// itself, a click on a task's box. Never call them from a menu command, a
// keyboard shortcut or a sync callback. The shared `Haptics` verbs stay
// no-ops on the Mac for that reason (they also run from keyboard paths).
//
// The verb picks the meaning; `registry/tokens.json` `haptics.events.*.mac`
// picks the feel (`RegistryTokens.MacHapticFeels`). The system setting
// "Force Click and haptic feedback" (System Settings ▸ Trackpad) and a
// Magic Mouse or a plain mouse silence every call; there is no app setting.

@MainActor
enum KitHaptics {
  static func press()     { perform(RegistryTokens.MacHapticFeels.press) }
  static func selection() { perform(RegistryTokens.MacHapticFeels.selection) }
  static func commit()    { perform(RegistryTokens.MacHapticFeels.commit) }
  static func threshold() { perform(RegistryTokens.MacHapticFeels.threshold) }
  static func success()   { perform(RegistryTokens.MacHapticFeels.success) }
  static func warning()   { perform(RegistryTokens.MacHapticFeels.warning) }

  /// Whether the event AppKit is handling now came from the pointer. A
  /// button's action also runs from VoiceOver and the keyboard; only a
  /// pointer click has a finger on the trackpad.
  static var isPointerEvent: Bool {
    switch NSApp.currentEvent?.type {
    case .leftMouseDown, .leftMouseUp, .leftMouseDragged: return true
    default: return false
    }
  }

  private static func perform(_ feel: String) {
    guard let pattern = pattern(named: feel) else { return }
    NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
  }

  private static func pattern(named feel: String) -> NSHapticFeedbackManager.FeedbackPattern? {
    switch feel {
    case "generic": return .generic
    case "alignment": return .alignment
    case "levelChange": return .levelChange
    default: return nil   // "none"
    }
  }
}

/// One `selection` tick each time a drag snaps to a NEW drop target (an
/// insertion gap, a sidebar row, an attachment well), never while it sits on
/// the same one. `validateDrop` runs on every pointer move, so the owner
/// reports the target it just showed and this decides whether that is new.
@MainActor
final class KitDropTargetFeel {
  private var current: AnyHashable?

  /// The drag now shows `target`; nil means it shows no drop target.
  func show(_ target: AnyHashable?) {
    guard let target else { current = nil; return }
    guard target != current else { return }
    current = target
    KitHaptics.selection()
  }

  /// The drag left, ended or dropped: the next target ticks again.
  func clear() { current = nil }
}
#endif
