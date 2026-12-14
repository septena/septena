// The premium language (docs/PREMIUM_LANGUAGE.md): the few pieces every paid
// surface draws with, so the plan page, the plan sheet, onboarding and every
// upsell line look like one product.
//
// - `PlanMark`: the plan's tile. Plus is a brand tile with an ink glyph; Pro
//   is an ink tile with a brand glyph. Free has no mark.
// - `PlanWordmark`: "Septena" in the label color, the plan name in the brand
//   color.
// - `BenefitTile` / `PlanBenefitRow`: one benefit: a small rounded tile in a soft
//   brand tint (`magicPlusSwiftUIColor` at 12% light / 16% dark) with a
//   brand-colored glyph, a short title, and one line of detail. Words come
//   from `plans.json` `benefits`.
//
// The brand color is `AppearancePreferences.magicPlusSwiftUIColor`:
// Persimmon under Colorful, the chosen fruit otherwise. Never system blue,
// never sparkles, never a lock or a badge on a feature.

import SwiftUI

extension PlanTier {
  /// What the plan gives, one line each (`plans.json` `benefits`).
  var benefits: [RegistryPlanBenefit] {
    switch self {
    case .plus: return RegistryPlans.plusBenefits
    case .pro: return RegistryPlans.proBenefits
    }
  }

  /// The button that opens the plan sheet on this plan ("See Plus").
  var seeTitle: String {
    switch self {
    case .plus: return RegistryPlans.Paywall.seePlus
    case .pro: return RegistryPlans.Paywall.seePro
    }
  }

  /// The mark's glyph (`icons.json`).
  var markIcon: String {
    switch self {
    case .plus: return "plans.plus"
    case .pro: return RegistryPlans.proCard.icon
    }
  }
}

/// The plan's tile. Sized by the caller; the corner and glyph scale with it.
struct PlanMark: View {
  let tier: PlanTier
  var size: CGFloat = 44

  private var appearance: AppearancePreferences { .shared }

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: size * 0.27, style: .continuous)
    ZStack {
      switch tier {
      case .plus:
        shape.fill(appearance.magicPlusSwiftUIColor.gradient)
      case .pro:
        shape.fill(Color.primary.gradient)
      }
      Image(systemName: RegistryIcons.sfSymbols[tier.markIcon] ?? "plus")
        .font(.system(size: size * 0.48, weight: .bold))
        .foregroundStyle(glyph)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }

  private var glyph: Color {
    switch tier {
    case .plus: return appearance.magicPlusInkSwiftUIColor
    case .pro: return appearance.magicPlusSwiftUIColor
    }
  }
}

/// "Septena Plus" / "Septena Pro": the product name in the label color, the
/// plan name in the brand color.
struct PlanWordmark: View {
  let tier: PlanTier
  var font: Font = .title2.weight(.bold)

  var body: some View {
    let full = tier.card?.title ?? tier.title
    let product = full.replacingOccurrences(of: tier.title, with: "").trimmingCharacters(in: .whitespaces)
    let plan = Text(tier.title).foregroundStyle(AppearancePreferences.shared.magicPlusSwiftUIColor)
    Group {
      if product.isEmpty {
        plan
      } else {
        Text("\(Text(product)) \(plan)")
      }
    }
    .font(font)
    .accessibilityLabel(full)
  }
}

/// One benefit's tile: a soft brand-tinted square with a brand-colored glyph.
struct BenefitTile: View {
  let icon: String
  var size: CGFloat = 30
  @Environment(\.colorScheme) private var colorScheme

  var body: some View {
    let brand = AppearancePreferences.shared.magicPlusSwiftUIColor
    RoundedRectangle(cornerRadius: size * 0.27, style: .continuous)
      .fill(brand.opacity(colorScheme == .dark ? 0.16 : 0.12))
      .frame(width: size, height: size)
      .overlay {
        Image(systemName: RegistryIcons.sfSymbols[icon] ?? "circle")
          .font(.system(size: size * 0.5, weight: .semibold))
          .foregroundStyle(brand)
      }
      .accessibilityHidden(true)
  }
}

/// A benefit as a row: tile, title, one line of detail. Never truncated: the
/// text wraps.
struct PlanBenefitRow: View {
  let benefit: RegistryPlanBenefit

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      BenefitTile(icon: benefit.icon)
      VStack(alignment: .leading, spacing: 2) {
        Text(benefit.title).font(.body.weight(.semibold))
        Text(benefit.detail).font(.subheadline).foregroundStyle(.secondary)
      }
      .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }
}

/// The plan's head: mark, wordmark, and one line under it.
struct PlanHead: View {
  let tier: PlanTier
  var line: String?
  var markSize: CGFloat = 56

  var body: some View {
    HStack(alignment: .center, spacing: 14) {
      PlanMark(tier: tier, size: markSize)
      VStack(alignment: .leading, spacing: 3) {
        PlanWordmark(tier: tier)
        if let line {
          Text(line).font(.subheadline).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      Spacer(minLength: 0)
    }
  }
}

/// The procedural topography wash behind destination paid surfaces (the plan
/// sheet and Settings ▸ Septena Plus). Keeps inline upsells untouched.
struct PlanWash: View {
  let tier: PlanTier
  var height: CGFloat = 180

  private let appearance = AppearancePreferences.shared
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorSchemeContrast) private var contrast
  @Environment(\.displayScale) private var displayScale

  private func params(phase: Double) -> HeaderWashParams {
    let isDark = colorScheme == .dark
    return HeaderWashParams(
      style: .topography,
      isDark: isDark,
      accent: appearance.brandRGB(isDark: isDark),
      intensity: tier == .pro ? 48 : 62,
      seed: 7,
      phase: phase,
      fadeHeight: height,
      mini: false,
      increaseContrast: contrast == .increased
    )
  }

  private var tintGradient: LinearGradient {
    let isDark = colorScheme == .dark
    let brand = appearance.magicPlusSwiftUIColor
    switch tier {
    case .plus:
      return LinearGradient(
        colors: [brand.opacity(isDark ? 0.16 : 0.10), .clear],
        startPoint: .top,
        endPoint: .bottom
      )
    case .pro:
      // Warm like Plus, deeper: a gray top read as dull (mz, 2026-12-14).
      return LinearGradient(
        stops: [
          .init(color: brand.opacity(isDark ? 0.24 : 0.17), location: 0),
          .init(color: brand.opacity(isDark ? 0.08 : 0.05), location: 0.55),
          .init(color: .clear, location: 1),
        ],
        startPoint: .top,
        endPoint: .bottom
      )
    }
  }

  var body: some View {
    ZStack {
      tintGradient
      if reduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled {
        let still = params(phase: 0)
        let scale = min(displayScale, 2.0)
        Canvas(opaque: false, rendersAsynchronously: false) { context, size in
          if let img = HeaderWashBitmapCache.image(for: still, size: size, scale: scale) {
            context.draw(Image(decorative: img, scale: scale), in: CGRect(origin: .zero, size: size))
          }
        }
      } else {
        TimelineView(.animation(minimumInterval: 1.0 / 15.0)) { timeline in
          let p = params(phase: timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3600))
          Canvas(opaque: false, rendersAsynchronously: true) { context, size in
            context.withCGContext { cg in HeaderWashEngine.draw(in: cg, size: size, params: p) }
          }
        }
      }
    }
    .frame(maxWidth: .infinity)
    .frame(height: height)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

extension RegistryPlanNote {
  /// The plan that answers this upsell moment (`upsells[].plan`, always a
  /// plan on sale); Plus when the moment names none.
  var tier: PlanTier { plan.flatMap(PlanTier.init(rawValue:)) ?? .plus }
}

/// A quiet inline upsell line where a limit is (task history, files): the
/// moment's plan mark, its title, its detail until the account has seen the
/// moment, and one brand-tinted button to the plan sheet. Text wraps; it
/// never truncates.
struct PlanUpsellLine: View {
  let moment: RegistryPlanNote
  /// Replaces the moment's title where the caller knows a better line.
  var title: String? = nil
  let seen: Bool
  let onSee: () -> Void

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      PlanMark(tier: moment.tier, size: 22)
      VStack(alignment: .leading, spacing: 4) {
        Text(title ?? moment.title).font(.caption).foregroundStyle(.secondary)
        if !seen {
          Text(moment.detail).font(.caption2).foregroundStyle(.secondary)
        }
        Button(moment.tier.seeTitle, action: onSee)
          .font(.caption.weight(.semibold))
          .buttonStyle(.borderless)
          .tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
      }
      .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
    }
  }
}

extension View {
  /// A plan's primary button: filled in the brand color, ink text. Never the
  /// system accent (docs/PREMIUM_LANGUAGE.md).
  @MainActor
  func planProminentButton() -> some View {
    let appearance = AppearancePreferences.shared
    return self
      .buttonStyle(.borderedProminent)
      .tint(appearance.magicPlusSwiftUIColor)
      .foregroundStyle(appearance.magicPlusInkSwiftUIColor)
  }
}
