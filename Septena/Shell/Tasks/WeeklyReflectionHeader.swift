import SwiftUI

// The Weekly Reflection header (docs/USER_STATS_SPEC.md §6, #56). Done and
// Let go lead as two equal numbers: the same face, size and ink, no arrow,
// no red, no comparison with another week. Under them, at most one quiet
// note from the shared core. It draws at the top of the weekly sweep sheet
// (both shells) and of the Logbook on iPhone and iPad; the Mac Logbook draws
// the same value in AppKit (`KitWeeklyReflectionCell`). Nothing shows while
// the synced setting `showReflectionStats` is off.

struct WeeklyReflectionHeader: View {
  /// The local day, from the caller's `DayClock` when it has one.
  var today: String = DayClock.appToday

  var body: some View {
    // Repaints when the counts or the setting change.
    let _ = StatDays.shared.revision
    if let reflection = WeeklyReflection.current(today: today) {
      VStack(alignment: .leading, spacing: 6) {
        HStack(alignment: .firstTextBaseline, spacing: 28) {
          figure(reflection.done, RegistrySurfaces.weeklyReflectionDoneLabel)
          figure(reflection.letGo, RegistrySurfaces.weeklyReflectionLetGoLabel)
          Spacer(minLength: 0)
        }
        if let note = reflection.note {
          Text(note)
            .font(.septenaMeta)
            .foregroundStyle(Theme.inkSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func figure(_ value: Int, _ label: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(value.formatted())
        .font(.septenaHeroMetric())
        .foregroundStyle(Theme.inkPrimary)
      Text(label)
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)
    }
    .accessibilityElement(children: .combine)
  }
}
