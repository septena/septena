// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §4): the conversation, then
// the form. Shared by iPhone, iPad and Mac: a Settings page on every one, a
// sheet from the iPad Help menu, a window from the Mac Help menu. Copy comes
// from the registry (`surfaces.json` `support`).
//
// Every message can carry one screenshot (§11.1): the form draws the app's
// window as it opens and shows it with Remove and Choose Image. A beta tester
// (§11.2) gets the beta mode: its own title and placeholder, and diagnostics
// always on, with the toggle hidden.

import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct SupportView: View {
  /// The Settings surface and navigation value (`settings.json` `contact_support`).
  static let surfaceID = "contact_support"
  /// The Beta page's surface and navigation value (`settings.json` `beta_feedback`).
  static let betaSurfaceID = "beta_feedback"
  /// The Mac support window's identifier.
  static let windowID = "septena-support"

  /// The message's first line when the form opens with an empty field (the
  /// beta checklist's "Beta: <item>").
  private let prefill: String?
  private let mode: SupportCenter.FormMode

  init(mode: SupportCenter.FormMode = .contact, prefill: String? = nil) {
    self.mode = mode
    self.prefill = prefill
  }

  @State private var center = SupportCenter.shared
  @State private var text = ""
  @State private var email = ""
  @State private var includeDiagnostics = false
  @FocusState private var messageFocused: Bool
  /// The image that goes with the message. Nil: none.
  @State private var attached: SupportScreenshot?
  /// The window as the form opened, so Add Screenshot can attach it again.
  @State private var windowCapture: SupportScreenshot?
  @State private var didCapture = false
  @State private var imageTooLarge = false
  #if os(iOS)
  @State private var photoItem: PhotosPickerItem?
  #else
  @State private var importingImage = false
  #endif

  private var isBeta: Bool { mode == .beta }

  var body: some View {
    Form {
      Section {
        if center.messages.isEmpty {
          Text(RegistrySupport.noMessages)
            .foregroundStyle(.secondary)
        } else {
          ForEach(center.messages) { message in
            SupportMessageRow(message: message)
          }
        }
      }

      Section {
        Link(destination: RegistrySettings.helpURL) {
          HStack {
            Text(RegistrySupport.helpLink)
            Spacer()
            Image(systemName: "arrow.up.right")
              .imageScale(.small)
              .foregroundStyle(.tertiary)
          }
          .contentShape(Rectangle())
        }
      } footer: {
        Text(RegistrySupport.helpHint)
      }

      Section {
        TextField(isBeta ? RegistrySupport.betaPlaceholder : RegistrySupport.messagePlaceholder,
                  text: $text, axis: .vertical)
          .lineLimit(4...12)
          .focused($messageFocused)
          .accessibilityLabel(RegistrySupport.messageLabel)
          .onChange(of: text) { _, newValue in
            if newValue.count > SupportWire.messageMaxChars {
              text = String(newValue.prefix(SupportWire.messageMaxChars))
            }
            center.resetSendState()
          }
        if center.needsEmail {
          TextField(RegistrySupport.emailFieldLabel, text: $email)
            .textContentType(.emailAddress)
            #if os(iOS)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
        }
      } header: {
        Text(RegistrySupport.messageLabel)
      } footer: {
        if center.needsEmail { Text(RegistrySupport.emailDetail) }
      }

      screenshotSection

      Section {
        // A tester always sends diagnostics (spec §11.2): no toggle.
        if !isBeta {
          Toggle(RegistrySupport.diagnosticsLabel, isOn: $includeDiagnostics)
        }
      } footer: {
        Text(isBeta ? RegistrySupport.betaDiagnosticsDetail : RegistrySupport.diagnosticsDetail)
      }

      Section {
        Button {
          Task { await send() }
        } label: {
          HStack {
            Text(center.sendState == .sending ? RegistrySupport.sending : RegistrySupport.send)
            if center.sendState == .sending {
              Spacer()
              ProgressView().controlSize(.small)
            }
          }
        }
        .disabled(!canSend)
        .keyboardShortcut(.return, modifiers: .command)
      } footer: {
        statusLine
      }
    }
    .formStyle(.grouped)
    .navigationTitle(isBeta ? RegistrySupport.betaTitle : RegistrySupport.title)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task {
      captureWindowOnce()
      if center.takeDiagnosticsOnOpen() { includeDiagnostics = true }
      if let prefill, text.isEmpty { text = prefill + "\n\n" }
      await center.refresh()
      await center.markRead()
    }
  }

  // MARK: - Screenshot

  @ViewBuilder private var screenshotSection: some View {
    Section {
      if let attached {
        Image(decorative: attached.image, scale: 1)
          .resizable()
          .scaledToFit()
          .frame(maxWidth: .infinity, maxHeight: 220)
          .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
          .padding(.vertical, 4)
        Button(RegistrySupport.screenshotRemove, role: .destructive) {
          self.attached = nil
          imageTooLarge = false
        }
      } else if let windowCapture {
        Button(RegistrySupport.screenshotAdd) {
          attached = windowCapture
          imageTooLarge = false
        }
      }
      chooseImageButton
    } footer: {
      if imageTooLarge {
        Text(RegistrySupport.screenshotTooLarge).foregroundStyle(OverdueRed.color)
      } else {
        Text(RegistrySupport.screenshotDetail)
      }
    }
  }

  @ViewBuilder private var chooseImageButton: some View {
    #if os(iOS)
    PhotosPicker(selection: $photoItem, matching: .images) {
      Text(RegistrySupport.screenshotChoose)
    }
    .onChange(of: photoItem) { _, item in
      guard let item else { return }
      Task {
        if let data = try? await item.loadTransferable(type: Data.self) { useImage(data) }
        photoItem = nil
      }
    }
    #else
    Button(RegistrySupport.screenshotChoose) { importingImage = true }
      .fileImporter(isPresented: $importingImage, allowedContentTypes: [.image]) { result in
        guard case .success(let url) = result else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if let data = try? Data(contentsOf: url) { useImage(data) }
      }
    #endif
  }

  /// A picked image replaces the attached one. Over 5 MB as JPEG too: the
  /// attached one stays and the footer says why.
  private func useImage(_ data: Data) {
    do {
      attached = try SupportScreenshot.encode(imageData: data)
      imageTooLarge = false
    } catch SupportScreenshot.EncodeError.tooLarge {
      imageTooLarge = true
    } catch {
      // Not an image the system can read: nothing changes.
    }
  }

  /// The window the sender was on: the capture made just before the form
  /// opened (the feedback button, the Help menu), else the app's window under
  /// this form (Settings). Attached by default; the sender sees it before Send.
  private func captureWindowOnce() {
    guard !didCapture else { return }
    didCapture = true
    let shot = center.takePendingScreenshot() ?? SupportWindowCapture.capture(belowPresented: true)
    windowCapture = shot
    attached = shot
  }

  private var canSend: Bool {
    guard center.sendState != .sending else { return false }
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    return !center.needsEmail || !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  @ViewBuilder private var statusLine: some View {
    switch center.sendState {
    case .sent:
      Text(RegistrySupport.sent)
    case .failed(let reason):
      VStack(alignment: .leading, spacing: 4) {
        Text(reason).foregroundStyle(OverdueRed.color)
        Button(RegistrySupport.sendAgain) { Task { await send() } }
          .disabled(!canSend)
      }
    case .idle, .sending:
      EmptyView()
    }
  }

  private func send() async {
    let sent = await center.send(text: text, email: email,
                                 includeDiagnostics: isBeta || includeDiagnostics,
                                 screenshot: attached,
                                 windowSize: windowCapture?.windowSize)
    if sent {
      text = ""
      attached = nil
      messageFocused = false
    }
  }
}

private struct SupportMessageRow: View {
  let message: SupportWire.Message

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text(message.isReply ? (message.authorName.map { "\(RegistrySupport.fromSeptena) · \($0)" } ?? RegistrySupport.fromSeptena) : RegistrySupport.fromYou)
          .font(.septenaLabel)
          .foregroundStyle(message.isReply ? .primary : .secondary)
        Spacer()
        Text(Date(timeIntervalSince1970: message.createdAt / 1000), format: .dateTime.month(.abbreviated).day().hour().minute())
          .font(.septenaCaption)
          .foregroundStyle(.secondary)
      }
      Text(message.text)
        .textSelection(.enabled)
    }
    .padding(.vertical, 2)
  }
}
