import SwiftUI
#if os(macOS)
import AppKit
#endif

// Symbol motion: one SF Symbol effect per meaning (docs/DesignSpec.md §9).
//
// The vocabulary lives in `registry/tokens.json` `motion.symbols` and reaches
// Swift as `RegistryTokens.SymbolMotion`. A call site names the moment
// (`.star`, `.reminderSet`, ...), never an effect: change the effect in the
// registry and every icon that carries the moment follows, on Apple, Android,
// Windows and the web.
//
// Rules: the effect plays once at the moment (a change, or the icon
// appearing) or lasts while a state is active (sync). Never on scroll, never
// as looping decoration. Reduce Motion is a hard switch: no effect at all,
// the symbol changes in place.

typealias SymbolMoment = RegistrySymbolMoment

extension RegistrySymbolMoment {
  static var star: Self { RegistryTokens.SymbolMotion.star }
  static var todayMark: Self { RegistryTokens.SymbolMotion.todayMark }
  static var listSelect: Self { RegistryTokens.SymbolMotion.listSelect }
  static var reminderSet: Self { RegistryTokens.SymbolMotion.reminderSet }
  static var magicPlus: Self { RegistryTokens.SymbolMotion.magicPlus }
  static var syncActive: Self { RegistryTokens.SymbolMotion.syncActive }
  static var emptyState: Self { RegistryTokens.SymbolMotion.emptyState }
}

/// Plays the moment's discrete effect each time `value` changes.
private struct SymbolMotionOnChange<V: Equatable>: ViewModifier {
  let moment: SymbolMoment
  let value: V
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    if reduceMotion {
      content
    } else {
      switch moment.apple {
      case "wiggle":
        content.contentTransition(transition).symbolEffect(.wiggle, options: .nonRepeating, value: value)
      case "breathe":
        content.contentTransition(transition).symbolEffect(.breathe, options: .nonRepeating, value: value)
      default:
        content.contentTransition(transition).symbolEffect(.bounce, options: .nonRepeating, value: value)
      }
    }
  }

  private var transition: ContentTransition {
    moment.replace ? .symbolEffect(.replace) : .identity
  }
}

/// Plays the moment's effect once when `flag` turns true (a reminder set, a
/// row selected), and nothing when it turns false.
private struct SymbolMotionOnTrue: ViewModifier {
  let moment: SymbolMoment
  let flag: Bool
  @State private var plays = 0

  func body(content: Content) -> some View {
    content
      .modifier(SymbolMotionOnChange(moment: moment, value: plays))
      .onChange(of: flag) { _, isOn in
        if isOn { plays += 1 }
      }
  }
}

/// Plays the moment's effect once when the icon appears. `drawOn` draws the
/// symbol in; the other effects play over the drawn symbol. The state lives
/// with the view's identity, so a row that scrolls out and back does not play
/// again.
private struct SymbolMotionOnAppear: ViewModifier {
  let moment: SymbolMoment
  @State private var plays = 0
  @State private var drawn = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    if reduceMotion {
      content
    } else if moment.apple == "drawOn" {
      // The hidden copy holds the layout so nothing moves while the symbol draws.
      content
        .opacity(0)
        .accessibilityHidden(true)
        .overlay {
          if drawn { content.transition(.symbolEffect(.drawOn)) }
        }
        .task {
          guard !drawn else { return }
          a11yAnimate(.default) { drawn = true }
        }
    } else {
      content
        .modifier(SymbolMotionOnChange(moment: moment, value: plays))
        .task { if plays == 0 { plays = 1 } }
    }
  }
}

/// Runs the moment's indefinite effect while `isActive` is true (sync).
private struct SymbolMotionWhileActive: ViewModifier {
  let moment: SymbolMoment
  let isActive: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    switch moment.apple {
    case "breathe":
      content.symbolEffect(.breathe, options: .repeat(.continuous), isActive: isActive && !reduceMotion)
    default:
      content.symbolEffect(.pulse, options: .repeat(.continuous), isActive: isActive && !reduceMotion)
    }
  }
}

extension View {
  /// Plays the moment's symbol effect each time `value` changes.
  func symbolMotion<V: Equatable>(_ moment: SymbolMoment, value: V) -> some View {
    modifier(SymbolMotionOnChange(moment: moment, value: value))
  }

  /// Plays the moment's symbol effect when `flag` turns true.
  func symbolMotion(_ moment: SymbolMoment, whenTrue flag: Bool) -> some View {
    modifier(SymbolMotionOnTrue(moment: moment, flag: flag))
  }

  /// Plays the moment's symbol effect once when the icon appears.
  func symbolMotionOnAppear(_ moment: SymbolMoment) -> some View {
    modifier(SymbolMotionOnAppear(moment: moment))
  }

  /// `symbolMotionOnAppear` when there is a moment; no motion otherwise.
  @ViewBuilder
  func symbolMotionOnAppear(_ moment: SymbolMoment?) -> some View {
    if let moment {
      modifier(SymbolMotionOnAppear(moment: moment))
    } else {
      self
    }
  }

  /// A toggle's icon (star, reminder). A moment that replaces its symbol
  /// (star to filled star) plays on both changes; another plays only when
  /// the toggle turns on. No moment: the icon does not move.
  @ViewBuilder
  func symbolMotion(_ moment: SymbolMoment?, toggle isOn: Bool) -> some View {
    if let moment {
      if moment.replace {
        symbolMotion(moment, value: isOn)
      } else {
        symbolMotion(moment, whenTrue: isOn)
      }
    } else {
      self
    }
  }

  /// Runs the moment's symbol effect while `isActive` is true.
  func symbolMotion(_ moment: SymbolMoment, isActive: Bool) -> some View {
    modifier(SymbolMotionWhileActive(moment: moment, isActive: isActive))
  }
}

#if os(macOS)
/// The AppKit shell reads the same vocabulary through `NSImageView`.
extension NSImageView {
  private static var reduceMotion: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  }

  /// Plays the moment's one-shot effect on the current symbol.
  func playSymbolMotion(_ moment: SymbolMoment) {
    guard !Self.reduceMotion, image != nil else { return }
    switch moment.apple {
    case "wiggle": addSymbolEffect(.wiggle, options: .nonRepeating)
    case "breathe": addSymbolEffect(.breathe, options: .nonRepeating)
    case "drawOn": addSymbolEffect(.drawOn, options: .nonRepeating)
    default: addSymbolEffect(.bounce, options: .nonRepeating)
    }
  }

  /// Sets `symbol`, with the replace transition when the moment asks for it,
  /// then plays the moment's effect. Use when the symbol itself changes
  /// (star to filled star).
  func setSymbolImage(_ symbol: NSImage, playing moment: SymbolMoment) {
    guard !Self.reduceMotion, image != nil else {
      image = symbol
      return
    }
    if moment.replace {
      setSymbolImage(symbol, contentTransition: .replace)
    } else {
      image = symbol
    }
    playSymbolMotion(moment)
  }

  /// Starts or stops the moment's indefinite effect (sync).
  func setSymbolMotion(_ moment: SymbolMoment, active: Bool) {
    if active && !Self.reduceMotion {
      switch moment.apple {
      case "breathe": addSymbolEffect(.breathe, options: .repeat(.continuous))
      default: addSymbolEffect(.pulse, options: .repeat(.continuous))
      }
    } else {
      removeAllSymbolEffects(animated: true)
    }
  }
}
#endif
