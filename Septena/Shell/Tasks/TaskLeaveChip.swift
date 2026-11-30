import SwiftUI

/// The destination chip a leaving row shows in place of its trailing cluster
/// (docs/TASK_LEAVE_MOTION_SPEC.md §4.1): the destination's glyph as the
/// sidebar draws it, and its name on one line. Only Today wears colour, as in
/// the sidebar; no new colours. The AppKit cell draws the same content
/// (`SeptaskKitTaskCell.showLeaveChip`).
struct TaskLeaveChip: View {
  let content: TaskLeaveChipContent

  private var face: RegistryTaskRowItem.Face {
    RegistryTaskRow.item(.taskRowScheduled).face
  }

  var body: some View {
    HStack(spacing: 4) {
      glyph
      Text(content.label)
        .font(Theme.taskRowFont(face))
        .foregroundStyle(Theme.inkSecondary)
        .lineLimit(1)
        .truncationMode(.tail)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(content.announcement)
  }

  @ViewBuilder private var glyph: some View {
    switch content.glyph {
    case .list(let iconId, let symbol):
      Image(systemName: symbol)
        .scaledFont(size: 11)
        .foregroundStyle(iconId == "list.today"
                         ? AppearancePreferences.shared.glyphSwiftUIColor(iconId)
                         : Color.secondary)
    case .project(let progress):
      ProjectProgressIcon(progress: progress, tint: Theme.inkSecondary, diameter: 12)
    case .area(let emoji):
      AreaIcon(diameter: 12, emoji: emoji)
    }
  }
}
