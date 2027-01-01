import SwiftUI

/// Septena's MCP Skills pane: the tasks brief only (the one skill this app's
/// data exposes), rendered in the full app's skill-page shape — summary,
/// tool list, conventions body, copy-to-clipboard.
///
/// Copy Skill copies the brief the server serves (`/skill.md`), the same text
/// web and Android copy (#1251). The bundled `TasksSkill` is a hand-kept
/// summary for this page only: it drifted from the server brief and has no
/// list of the agent skills (`septena.app/skills/…`), so pasting it taught an
/// agent less than the other platforms did. While the brief loads, Copy is
/// off; when it fails, the page says so and Copy stays off.
struct TasksSkillPane: View {
  @State private var copied = false
  @State private var brief: String?
  @State private var loadFailed = false
  private var skill: SectionSkill { TasksSkill.skill }

  var body: some View {
    Form {
      Section {
        Text(skill.summary)
      } footer: {
        Text(.init(SectionSkill.preamble))
      }

      Section(RegistrySettings.copy("mcp_skills", "toolsHeading")) {
        ForEach(skill.tools, id: \.name) { tool in
          VStack(alignment: .leading, spacing: 2) {
            Text(tool.name).font(.callout.weight(.medium)).monospaced()
            Text(tool.blurb).font(.caption).foregroundStyle(.secondary)
            if let inputs = tool.inputs {
              Text(inputs).font(.caption2).foregroundStyle(.tertiary).monospaced()
            }
          }
          .padding(.vertical, 2)
        }
      }

      Section(RegistrySettings.copy("mcp_skills", "conventionsHeading")) {
        Text(.init(skill.body))
          .font(.callout)
      }

      Section {
        Button {
          guard let brief else { return }
          SkillCopy.copy(brief)
          a11yAnimate { copied = true }
          Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            a11yAnimate { copied = false }
          }
        } label: {
          Label(copied ? "Copied" : RegistrySettings.copy("mcp_skills", "copySkill"), systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        .disabled(brief == nil)
      } footer: {
        Text(RegistrySettings.copy("mcp_skills", loadFailed ? "loadFailed" : "copyFooter"))
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistrySettings.label(surface: "mcp_skills"))
    .task { await loadBrief() }
  }

  /// The brief as the server serves it. A public, unauthenticated read.
  private func loadBrief() async {
    guard brief == nil else { return }
    let url = TaskBackendClient.baseURL.appendingPathComponent("skill.md")
    do {
      let (data, response) = try await URLSession.shared.data(from: url)
      guard (response as? HTTPURLResponse)?.statusCode == 200,
            let text = String(data: data, encoding: .utf8),
            !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        loadFailed = true
        return
      }
      brief = text
      loadFailed = false
    } catch {
      loadFailed = true
    }
  }
}
