import AuthenticationServices
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

// Sign-in for the task backend, in one place. Septena is backend-only
// (docs/SEPTENA_BACKEND.md §9, phase 4): signed out, it keeps working on the
// local store and queues every edit in the sync outbox, and it asks to sign in
// on the welcome, on Today, and in Settings ▸ Account. All three ask through
// the pieces below, so the flow exists once. The methods (Apple, email code,
// device approval) come from `registry/sign-in.json` and the server's
// `GET /v1/auth/methods` (ADR 0047, docs/SIGN_IN_SURFACES_SPEC.md).

/// The flow itself: a nonce for Apple, then the identity token to the backend.
@MainActor
enum SeptenaSignIn {
  /// Whether this build may use native Sign in with Apple. Apple grants that
  /// entitlement to App Store and development builds only, never to a
  /// Developer ID one, so the Mac download signs in with a code (ADR 0016).
  static let appleAvailable: Bool = {
    #if os(macOS)
    guard let task = SecTaskCreateFromSelf(nil) else { return false }
    return SecTaskCopyValueForEntitlement(task, "com.apple.developer.applesignin" as CFString, nil) != nil
    #else
    return true
    #endif
  }()

  /// Fills Apple's request. Returns the raw nonce, which the backend needs.
  static func prepare(_ request: ASAuthorizationAppleIDRequest) -> String {
    let nonce = TaskBackendClient.makeNonce()
    request.requestedScopes = []
    request.nonce = nonce.hashed
    return nonce.raw
  }

  /// Outcome of finishing a Sign in with Apple or OIDC sign-in attempt.
  enum FinishOutcome {
    case done
    case error(String)
    case collision(BackendAccountExistsError)
  }

  /// Hands Apple's result to the backend.
  static func finishOutcome(_ result: Result<ASAuthorization, Error>, rawNonce: String?) async -> FinishOutcome {
    switch result {
    case .failure(let error):
      if (error as? ASAuthorizationError)?.code == .canceled { return .done }
      return .error(error.localizedDescription)
    case .success(let auth):
      guard let credential = auth.credential as? ASAuthorizationAppleIDCredential,
            let data = credential.identityToken,
            let token = String(data: data, encoding: .utf8),
            let rawNonce else {
        return .error(String(localized: "Apple sign-in couldn’t be completed.",
                             comment: "Septena sign-in: Apple returned no identity token"))
      }
      do {
        try await TaskSyncEngine.shared.signIn(identityToken: token, rawNonce: rawNonce)
        TaskNotices.clearSignInDismissal()
        return .done
      } catch let collision as BackendAccountExistsError {
        return .collision(collision)
      } catch is TaskSyncEngine.AccountSwitchDeclined {
        return .done
      } catch {
        return .error((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
      }
    }
  }

  /// Backwards-compatible wrapper returning an optional error line.
  static func finish(_ result: Result<ASAuthorization, Error>, rawNonce: String?) async -> String? {
    switch await finishOutcome(result, rawNonce: rawNonce) {
    case .done: return nil
    case .error(let msg): return msg
    case .collision(let c):
      return RegistrySignIn.ExistingAccount.detail(email: c.email, provider: c.provider.capitalized)
    }
  }
}

// MARK: - Web OIDC via ASWebAuthenticationSession (ADR 0047, #639)

/// Runs a system browser authentication sheet (`ASWebAuthenticationSession`)
/// returning the `oidc_code` from `septena://auth/callback?oidc_code=...`.
@MainActor
final class SeptenaOidcBrowser: NSObject, ASWebAuthenticationPresentationContextProviding {
  static let callbackScheme = "septena"
  static let callbackURL = "septena://auth/callback"

  private var session: ASWebAuthenticationSession?

  static func run(url: URL) async -> Result<String?, Error> {
    let runner = SeptenaOidcBrowser()
    return await runner.start(url: url)
  }

  private func start(url: URL) async -> Result<String?, Error> {
    await withCheckedContinuation { continuation in
      let authSession = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.callbackScheme) { [weak self] callbackURL, error in
        self?.session = nil
        if let error {
          if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
            continuation.resume(returning: .success(nil))
          } else {
            continuation.resume(returning: .failure(error))
          }
          return
        }
        guard let callbackURL,
              let comps = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false) else {
          continuation.resume(returning: .failure(TaskBackendError.badResponse("callback")))
          return
        }
        if let err = comps.queryItems?.first(where: { $0.name == "oidc_error" })?.value {
          if err == "cancelled" || err == "access_denied" {
            continuation.resume(returning: .success(nil))
          } else {
            continuation.resume(returning: .failure(TaskBackendError.http(status: 400, code: err)))
          }
          return
        }
        let code = comps.queryItems?.first(where: { $0.name == "oidc_code" })?.value
        continuation.resume(returning: .success(code))
      }
      authSession.presentationContextProvider = self
      authSession.prefersEphemeralWebBrowserSession = false
      self.session = authSession
      if !authSession.start() {
        self.session = nil
        continuation.resume(returning: .failure(TaskBackendError.network("Could not open browser sign-in.")))
      }
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    Self.anchor()
  }

  /// The window a browser sheet attaches to. Also used by the import sign-in.
  static func anchor() -> ASPresentationAnchor {
    #if os(macOS)
    return NSApp.keyWindow ?? NSApp.mainWindow ?? NSApp.windows.first ?? NSWindow()
    #else
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.flatMap(\.windows).first(where: \.isKeyWindow)
      ?? scenes.first?.windows.first
      ?? ASPresentationAnchor()
    #endif
  }
}

// MARK: - Methods

/// The sign-in methods this screen offers (ADR 0047,
/// docs/SIGN_IN_SURFACES_SPEC.md §3): the registry's list for this platform,
/// without a method whose flow here is `.unavailable`, one the server has off
/// (`GET /v1/auth/methods`), or one this build does not implement. Until the
/// server answers, and when it cannot be reached, the list is Apple (when
/// this build has it) and device approval: no button that cannot work.
@MainActor @Observable
final class SeptenaSignInMethods {
  static let shared = SeptenaSignInMethods()

  /// The server's list, or nil before the first answer.
  private var serverEntries: [BackendAuthMethods.Method]?
  private var lastFetch: Date?
  private var fetching = false

  func serverEntry(for id: RegistrySignInMethodId) -> BackendAuthMethods.Method? {
    serverEntries?.first(where: { $0.id == id.rawValue })
  }

  var methods: [RegistrySignInMethod] {
    let platform = RegistryPlatform.current
    let entries = serverEntries ?? [
      BackendAuthMethods.Method(id: RegistrySignInMethodId.apple.rawValue, web: nil, native: nil),
      BackendAuthMethods.Method(id: RegistrySignInMethodId.device.rawValue, web: nil, native: nil),
    ]
    let byId = Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0) })
    return RegistrySignIn.methods(on: platform).filter { method in
      guard let flow = method.flows[platform], flow != .unavailable else { return false }
      guard let entry = byId[method.id.rawValue] else { return false }
      return Self.isUsable(method.id, entry: entry)
    }
  }

  func usesWebOidc(for id: RegistrySignInMethodId) -> Bool {
    switch id {
    case .apple: return !SeptenaSignIn.appleAvailable && serverEntry(for: .apple)?.web == true
    case .google, .microsoft: return serverEntry(for: id)?.web == true
    case .email, .device: return false
    }
  }

  private static func isUsable(_ id: RegistrySignInMethodId, entry: BackendAuthMethods.Method) -> Bool {
    switch id {
    case .apple: return SeptenaSignIn.appleAvailable || entry.web == true
    case .google, .microsoft: return entry.web == true
    case .email, .device: return true
    }
  }

  /// Asks the server which methods are on. At most once a minute; a failure
  /// keeps the list it had.
  func refresh() async {
    guard !fetching else { return }
    if let lastFetch, Date().timeIntervalSince(lastFetch) < 60 { return }
    fetching = true
    defer { fetching = false }
    guard let entries = try? await TaskBackendClient.shared.signInMethodEntries() else { return }
    serverEntries = entries
    lastFetch = Date()
  }
}

// MARK: - SwiftUI

/// A step of the sign-in screen.
enum SeptenaSignInStep: String, Identifiable {
  case methods
  case email
  case device

  var id: String { rawValue }
}

/// Why the person signs in. The welcome has two ways in: a new account and an
/// existing one. Both reach the same server call (a first sign-in creates the
/// account), so the purpose only changes the words and leaves out device
/// approval for a new account: that method signs in to an account that
/// exists on another device.
enum SeptenaSignInPurpose {
  case signIn
  case createAccount
}

/// The sign-in methods, in registry order, with the Terms line under them.
/// Apple runs in place; email and device approval hand their step to
/// `onChoose`. `compact` is the size for an inline notice.
struct SeptenaSignInMethodList: View {
  var compact = false
  var purpose: SeptenaSignInPurpose = .signIn
  let onChoose: (SeptenaSignInStep) -> Void
  @Environment(\.colorScheme) private var colorScheme
  @State private var rawNonce: String?
  @State private var working = false
  @State private var error: String?
  @State private var collision: BackendAccountExistsError?
  private var available: SeptenaSignInMethods { .shared }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(shownMethods) { method in
        switch method.id {
        case .apple:
          if SeptenaSignIn.appleAvailable {
            appleButton
          } else {
            methodButton(method) { startOidc(provider: "apple") }
          }
        case .google:
          methodButton(method) { startOidc(provider: "google") }
        case .microsoft:
          methodButton(method) { startOidc(provider: "microsoft") }
        case .email:
          methodButton(method) { onChoose(.email) }
        case .device:
          methodButton(method) { onChoose(.device) }
        }
      }
      if let error {
        Text(error).font(.caption).foregroundStyle(OverdueRed.color)
      }
      SeptenaSignInTermsLine()
    }
    .task { await available.refresh() }
    .sheet(item: $collision) { item in
      SeptenaCollisionLinkSheet(collision: item) { collision = nil }
    }
  }

  /// The Apple button matches the height of a large bordered button.
  #if os(macOS)
  private static let appleButtonHeight: CGFloat = 36
  #else
  private static let appleButtonHeight: CGFloat = 50
  #endif

  private var shownMethods: [RegistrySignInMethod] {
    purpose == .createAccount ? available.methods.filter { $0.id != .device } : available.methods
  }

  private func startOidc(provider: String) {
    guard !working, let url = TaskBackendClient.oidcStartURL(provider: provider, returnTo: SeptenaOidcBrowser.callbackURL) else { return }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      switch await SeptenaOidcBrowser.run(url: url) {
      case .failure(let err):
        error = (err as? LocalizedError)?.errorDescription ?? err.localizedDescription
      case .success(nil):
        return
      case .success(let code?):
        do {
          try await TaskSyncEngine.shared.signIn(oidcCode: code)
          TaskNotices.clearSignInDismissal()
        } catch let exists as BackendAccountExistsError {
          collision = exists
        } catch is TaskSyncEngine.AccountSwitchDeclined {
          return
        } catch {
          self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
      }
    }
  }

  @ViewBuilder
  private var appleButton: some View {
    if working {
      ProgressView().controlSize(.small).frame(height: compact ? 32 : 36)
    } else {
      SignInWithAppleButton(purpose == .createAccount ? .signUp : .signIn) { request in
        rawNonce = SeptenaSignIn.prepare(request)
      } onCompletion: { result in
        working = true
        Task { @MainActor in
          switch await SeptenaSignIn.finishOutcome(result, rawNonce: rawNonce) {
          case .done: error = nil
          case .error(let msg): error = msg
          case .collision(let exists): collision = exists
          }
          rawNonce = nil
          working = false
        }
      }
      .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
      // Apple's minimum for the "Sign in with Apple" label is 140 x 30.
      .frame(width: compact ? 180 : nil, height: compact ? 32 : Self.appleButtonHeight)
      .frame(maxWidth: compact ? 320 : 400)
    }
  }

  private func methodButton(_ method: RegistrySignInMethod, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Label { Text(method.title) } icon: { SeptenaSignInMethodIcon(token: method.icon) }
        .frame(maxWidth: compact ? nil : 400)
    }
    .buttonStyle(.bordered)
    .controlSize(compact ? .regular : .large)
    .disabled(working)
  }
}

/// A sign-in method's icon: the provider's own mark (`icons.json` `signInMarks`)
/// when it has one, else the token's SF Symbol. Apple's mark draws in the text
/// color (black in light mode, white in dark); Google and Microsoft keep their
/// colors. The same marks draw on every platform.
struct SeptenaSignInMethodIcon: View {
  let token: String?

  var body: some View {
    if let token, let mark = RegistrySignInMarks.mark(for: token) {
      Image(mark.asset)
        .resizable()
        .scaledToFit()
        .frame(width: 18, height: 18)
        .foregroundStyle(.primary)
        .accessibilityHidden(true)
    } else {
      Image(systemName: token.flatMap { RegistryIcons.sfSymbols[$0] } ?? "person.crop.circle")
    }
  }
}

// MARK: - Collision link sheet (ADR 0047 decision 5)

struct SeptenaCollisionLinkSheet: View {
  let collision: BackendAccountExistsError
  let onClose: () -> Void

  @State private var code = ""
  @State private var working = false
  @State private var error: String?

  private var providerName: String {
    RegistrySignInMethodId(rawValue: collision.provider).flatMap { RegistrySignIn.method($0)?.name }
      ?? collision.provider.capitalized
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(RegistrySignIn.ExistingAccount.title)
        .font(.title2.weight(.semibold))
      Text(RegistrySignIn.ExistingAccount.detail(email: collision.email, provider: providerName))
        .fixedSize(horizontal: false, vertical: true)
      if let linkToken = collision.linkToken {
        TextField(RegistrySignIn.Email.codeLabel, text: $code)
          .textContentType(.oneTimeCode)
          #if os(iOS)
          .keyboardType(.numberPad)
          #endif
          .autocorrectionDisabled()
          .textFieldStyle(.roundedBorder)
          .onChange(of: code) { _, value in
            let digits = String(value.filter { ("0"..."9").contains($0) }.prefix(6))
            if digits != value { code = digits }
          }
          .disabled(working)
        Button {
          submit(linkToken: linkToken)
        } label: {
          Text(RegistrySignIn.Email.signIn).frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .keyboardShortcut(.defaultAction)
        .disabled(working || code.count != 6)
      } else {
        Text(RegistrySignIn.ExistingAccount.manualDetail(email: collision.email, provider: providerName))
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
      if working { ProgressView().controlSize(.small) }
      if let error {
        Text(error).font(.callout).foregroundStyle(OverdueRed.color)
          .fixedSize(horizontal: false, vertical: true)
      }
      HStack {
        Spacer()
        Button(RegistrySignIn.Manage.cancel, role: .cancel, action: onClose)
          .keyboardShortcut(.cancelAction)
      }
    }
    .padding(24)
    #if os(macOS)
    .frame(width: 420)
    #else
    .presentationDetents([.medium])
    #endif
  }

  private func submit(linkToken: String) {
    guard code.count == 6, !working else { return }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      do {
        try await TaskSyncEngine.shared.signIn(linkToken: linkToken, code: code)
        TaskNotices.clearSignInDismissal()
        onClose()
      } catch is TaskSyncEngine.AccountSwitchDeclined {
        onClose()
      } catch BackendEmailSignInError.wrongCode(let left) where left > 0 {
        code = ""
        error = RegistrySignIn.Errors.wrongCode(count: left)
      } catch BackendEmailSignInError.wrongCode, BackendEmailSignInError.tooManyAttempts {
        error = RegistrySignIn.Errors.tooManyTries
      } catch BackendEmailSignInError.expired {
        error = RegistrySignIn.Errors.codeExpired
      } catch {
        self.error = RegistrySignIn.Errors.network
      }
    }
  }
}

/// "By continuing, you agree to the Terms of Use and the Privacy Policy."
/// with both links (#564).
struct SeptenaSignInTermsLine: View {
  var body: some View {
    Text(Self.line)
      .font(.footnote)
      .foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }

  private static var line: AttributedString {
    var terms = AttributedString(RegistrySignIn.Copy.termsLabel)
    terms.link = RegistrySignIn.termsURL
    var privacy = AttributedString(RegistrySignIn.Copy.privacyLabel)
    privacy.link = RegistrySignIn.privacyURL
    let marker = "\u{1F}"
    let template = RegistrySignIn.Copy.terms(terms: marker, privacy: marker)
    let parts = template.components(separatedBy: marker)
    guard parts.count == 3 else { return AttributedString(template) }
    return AttributedString(parts[0]) + terms + AttributedString(parts[1]) + privacy + AttributedString(parts[2])
  }
}

/// The sign-in screen (ADR 0047): the heading, the methods and the Terms
/// line, then the email or device step in place. Every way in opens it: the
/// Today notice (both shells), and through `SeptenaSignInButton` the first
/// run and Settings ▸ Account. It closes itself once signed in.
struct SeptenaSignInScreen: View {
  var start: SeptenaSignInStep = .methods
  var purpose: SeptenaSignInPurpose = .signIn
  let onClose: () -> Void
  @State private var step: SeptenaSignInStep?
  private var sync: TaskSyncEngine { .shared }

  var body: some View {
    VStack(spacing: 0) {
      switch step ?? start {
      case .methods:
        VStack(alignment: .leading, spacing: 16) {
          Text(RegistrySignIn.Copy.heading).font(.title2.weight(.semibold))
          Text(RegistrySignIn.Copy.subheading)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
          SeptenaSignInMethodList(purpose: purpose) { step = $0 }
          HStack {
            Spacer()
            Button("Cancel", role: .cancel, action: onClose)
              .keyboardShortcut(.cancelAction)
          }
        }
        .padding(24)
      case .email:
        SeptenaEmailSignInForm(onClose: onClose)
      case .device:
        SeptenaDeviceSignInSheet(onClose: onClose)
      }
    }
    #if os(macOS)
    .frame(width: 420)
    #else
    .presentationDetents([.medium, .large])
    #endif
    .onChange(of: sync.signedIn) { _, signedIn in
      if signedIn { onClose() }
    }
  }
}

/// Sign-in on the welcome, in Settings and on the Today notice. Full size
/// lists the methods in place; `compact` (the `.signIn` notice in
/// `TaskNotices`) is one button that opens the sign-in screen.
struct SeptenaSignInButton: View {
  var compact = false
  var title: String?
  var purpose: SeptenaSignInPurpose = .signIn
  /// The tint of the sheet the email and device steps open in. The first run
  /// passes the brand color, because a sheet does not take the tint of the
  /// view that presents it.
  var sheetTint: Color?
  @State private var presented: SeptenaSignInStep?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if compact {
        Button(title ?? RegistrySignIn.Copy.heading) { presented = .methods }
          .buttonStyle(.bordered)
          .controlSize(.small)
      } else {
        SeptenaSignInMethodList(purpose: purpose) { presented = $0 }
      }
    }
    .sheet(item: $presented) { step in
      SeptenaSignInScreen(start: step) { presented = nil }
        .tint(sheetTint)
    }
  }
}

// MARK: - Email code

/// Sign-in with a code mailed to an address (ADR 0047): the address, Send
/// code, then the code and Sign in. A new address creates an account. Every
/// wait ends: a request fails after the client's timeout, and the code step
/// says so when the code has expired.
struct SeptenaEmailSignInForm: View {
  let onClose: () -> Void

  private enum Field: Hashable { case email, code }

  @State private var email = ""
  @State private var code = ""
  /// The address the live code went to; nil on the address step.
  @State private var sentTo: String?
  @State private var codeLength = 6
  @State private var expiresAt: Date?
  @State private var working = false
  @State private var error: String?
  @FocusState private var focus: Field?

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(RegistrySignIn.method(.email)?.title ?? RegistrySignIn.Copy.heading)
        .font(.title2.weight(.semibold))
      if let sentTo {
        Text(RegistrySignIn.Email.codeSent(email: sentTo))
          .fixedSize(horizontal: false, vertical: true)
        codeField
        Button(action: verify) {
          Text(RegistrySignIn.Email.signIn).frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .keyboardShortcut(.defaultAction)
        .disabled(working || code.count != codeLength)
        // One line each, so neither wraps beside the other at large text
        // sizes (#1254).
        VStack(alignment: .leading, spacing: 10) {
          Button(RegistrySignIn.Email.resend) { send(to: sentTo) }
          Button(RegistrySignIn.Email.differentEmail, action: useDifferentEmail)
        }
        .buttonStyle(.borderless)
        .disabled(working)
      } else {
        emailField
        Button { send(to: email) } label: {
          Text(RegistrySignIn.Email.sendCode).frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .keyboardShortcut(.defaultAction)
        .disabled(working || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      if working { ProgressView().controlSize(.small) }
      if let error {
        Text(error).font(.callout).foregroundStyle(OverdueRed.color)
          .fixedSize(horizontal: false, vertical: true)
      }
      SeptenaSignInTermsLine()
      HStack {
        Spacer()
        Button("Cancel", role: .cancel, action: onClose)
          .keyboardShortcut(.cancelAction)
      }
    }
    .padding(24)
    .onAppear { focus = sentTo == nil ? .email : .code }
    // The code's lifetime: once it has passed, say so instead of waiting
    // for a code that can no longer work.
    .task(id: expiresAt) {
      guard let expiresAt else { return }
      let wait = expiresAt.timeIntervalSinceNow
      if wait > 0 {
        do { try await Task.sleep(for: .seconds(wait)) } catch { return }
      }
      if !working { self.error = RegistrySignIn.Errors.codeExpired }
    }
  }

  private var emailField: some View {
    TextField(RegistrySignIn.Email.emailLabel, text: $email,
              prompt: Text(RegistrySignIn.Email.emailPlaceholder))
      .textContentType(.emailAddress)
      #if os(iOS)
      .keyboardType(.emailAddress)
      .textInputAutocapitalization(.never)
      #endif
      .autocorrectionDisabled()
      .textFieldStyle(.roundedBorder)
      .focused($focus, equals: .email)
      .onSubmit { send(to: email) }
      .disabled(working)
  }

  private var codeField: some View {
    TextField(RegistrySignIn.Email.codeLabel, text: $code)
      .textContentType(.oneTimeCode)
      #if os(iOS)
      .keyboardType(.numberPad)
      #endif
      .autocorrectionDisabled()
      .font(.title3.monospacedDigit())
      .textFieldStyle(.roundedBorder)
      .focused($focus, equals: .code)
      .task(id: working) { if !working { focus = .code } }
      .onSubmit(verify)
      .onChange(of: code) { _, value in
        let digits = String(value.filter { ("0"..."9").contains($0) }.prefix(codeLength))
        if digits != value { code = digits }
      }
      .disabled(working)
  }

  /// A plain shape check before the server's own: one `@`, a dot in the domain.
  static func isPlausibleEmail(_ address: String) -> Bool {
    let parts = address.split(separator: "@", omittingEmptySubsequences: false)
    guard parts.count == 2, !parts[0].isEmpty, address.count <= 254 else { return false }
    let domain = parts[1]
    return domain.contains(".") && !domain.hasPrefix(".") && !domain.hasSuffix(".")
      && !address.contains(where: \.isWhitespace)
  }

  private func send(to raw: String) {
    let address = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !working else { return }
    guard Self.isPlausibleEmail(address) else {
      error = RegistrySignIn.Errors.invalidEmail
      return
    }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      do {
        let sent = try await TaskBackendClient.shared.startEmailSignIn(email: address)
        codeLength = sent.codeLength
        code = ""
        sentTo = address
        expiresAt = Date().addingTimeInterval(TimeInterval(sent.expiresInSeconds))
        // The code field focuses itself once it is drawn and enabled
        // (`codeField`'s `.task(id: working)`). Focus set here landed on a
        // field that was not drawn yet and still disabled, so the
        // keyboard's code suggestion from Mail showed and went away (#1254).
      } catch BackendEmailSignInError.invalidRequest {
        self.error = RegistrySignIn.Errors.invalidEmail
      } catch {
        self.error = Self.message(for: error)
      }
    }
  }

  private func verify() {
    guard let sentTo, code.count == codeLength, !working else { return }
    if let expiresAt, expiresAt <= Date() {
      error = RegistrySignIn.Errors.codeExpired
      return
    }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      do {
        try await TaskSyncEngine.shared.signIn(email: sentTo, code: code)
        TaskNotices.clearSignInDismissal()
        onClose()
      } catch is TaskSyncEngine.AccountSwitchDeclined {
        // The user kept this device's tasks; nothing went wrong.
        onClose()
      } catch BackendEmailSignInError.invalidRequest {
        self.error = RegistrySignIn.Errors.codeExpired
      } catch {
        code = ""
        self.error = Self.message(for: error)
        focus = .code
      }
    }
  }

  private func useDifferentEmail() {
    sentTo = nil
    code = ""
    expiresAt = nil
    error = nil
    focus = .email
  }

  /// The registry's line for a failed start or verify.
  private static func message(for error: Error) -> String {
    switch error {
    case BackendEmailSignInError.wrongCode(let left) where left > 0:
      return RegistrySignIn.Errors.wrongCode(count: left)
    case BackendEmailSignInError.wrongCode, BackendEmailSignInError.tooManyAttempts:
      return RegistrySignIn.Errors.tooManyTries
    case BackendEmailSignInError.expired:
      return RegistrySignIn.Errors.codeExpired
    case BackendEmailSignInError.rateLimited:
      return RegistrySignIn.Errors.rateLimited
    case TaskBackendError.keychainUnavailable:
      return TaskBackendError.keychainUnavailable.errorDescription ?? RegistrySignIn.Errors.network
    default:
      // Unreachable, switched off (503) or an answer this build cannot read.
      return RegistrySignIn.Errors.network
    }
  }
}

/// Settings ▸ Account and the task backend pane: who is signed in, the sync
/// state, and sign-in or sign-out.
struct SeptenaSyncAccountSection: View {
  private static let syncSection = RegistrySettings.section("sync", page: RegistrySettings.PageID.account)
  private var sync: TaskSyncEngine { .shared }
  @State private var copiedAccountID = false
  @State private var showingPlans = false

  private var deviceBlocked: Bool { PlanStatus.shared.deviceNotSyncing || sync.deviceNotSyncing }

  var body: some View {
    Section {
      if sync.signedIn {
        LabeledContent(Self.syncSection?.header ?? "") {
          Text(statusLine).foregroundStyle(.secondary)
        }
        .sheet(isPresented: $showingPlans) {
          SeptenaPlusSheet(upsellID: "second_device")
        }
        if deviceBlocked, let moment = RegistryPlans.upsell("second_device") {
          VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
              PlanMark(tier: .plus, size: 28)
              VStack(alignment: .leading, spacing: 2) {
                Text(moment.title).font(.body.weight(.semibold))
                Text(moment.detail).font(.subheadline).foregroundStyle(.secondary)
              }
              .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 12) {
              SyncThisDeviceButton()
              Button(RegistryPlans.Paywall.seePlus) { showingPlans = true }
                .tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
            }
          }
          .padding(.vertical, 2)
        }
        if let accountID = sync.accountID, !accountID.isEmpty {
          LabeledContent(RegistrySettings.copy("sync_account_status", "accountIdLabel")) {
            HStack(spacing: 8) {
              Text(accountID)
                .font(.septenaMeta)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
                .textSelection(.enabled)
              Button {
                SeptenaPasteboard.copy(accountID)
                copiedAccountID = true
                Task { @MainActor in
                  try? await Task.sleep(nanoseconds: 2_000_000_000)
                  copiedAccountID = false
                }
              } label: {
                Label(
                  RegistrySettings.copy("sync_account_status", copiedAccountID ? "copied" : "copy"),
                  systemImage: copiedAccountID ? "checkmark" : "doc.on.doc"
                )
              }
              .buttonStyle(.borderless)
            }
          }
        }
        if let error = sync.lastError {
          Text(error).font(.caption).foregroundStyle(OverdueRed.color)
          // Get help (docs/SUPPORT_SPEC.md §12): the message carries the
          // request id of the failed answer.
          Button(RegistrySupport.getHelp) { SeptenaSupport.open(.contact, fromError: true) }
            .font(.caption)
        }
        Button(role: .destructive) {
          Task { await sync.signOut() }
        } label: {
          Label(RegistryActions.title(.accountSignOut), systemImage: "rectangle.portrait.and.arrow.right")
        }
      } else if SeptenaLocalMode.isOn {
        // Local mode (ADR 0077): what this device has, what an account adds,
        // and that sign-in moves the tasks here into the account.
        SeptenaLocalModeCard()
      } else {
        Text(signedOutLine).foregroundStyle(.secondary)
        SeptenaSignInButton()
      }
    } header: {
      if let header = Self.syncSection?.header {
        Text(header)
      }
    } footer: {
      if sync.signedIn, !PlanStatus.shared.isPlus, PlanStatus.shared.plan != .device {
        Text(RegistrySettings.copy("sync_account_status", "freeSyncFooter"))
      } else if offered.contains(where: { RegistrySignIn.method($0)?.createsAccount == true }) {
        Text(RegistrySignIn.Manage.footer)
      }
    }
  }

  private var offered: [RegistrySignInMethodId] { SeptenaSignInMethods.shared.methods.map(\.id) }

  private var signedOutLine: String {
    if sync.hadAccount, sync.pendingOps > 0 {
      return String(localized: "Not signed in. \(sync.pendingOps) changes are waiting on this device and sync when you sign in.",
                    comment: "Septena sync: signed out with queued edits")
    }
    if offered.contains(where: { RegistrySignIn.method($0)?.createsAccount == true }) {
      return RegistrySignIn.Copy.subheading
    }
    return RegistryDeviceSignIn.intro
  }

  private var statusLine: String {
    if deviceBlocked {
      return RegistrySettings.copy("sync_account_status", "notSyncing")
    }
    var parts: [String] = []
    parts.append(sync.isSyncing ? RegistrySettings.copy("syncStatus", "syncing") : (sync.wsConnected ? RegistrySettings.copy("sync_account_status", "syncing") : "Waiting for connection"))
    if sync.pendingOps > 0 { parts.append("\(sync.pendingOps) to send") }
    if let last = sync.lastPull {
      parts.append("updated \(last.formatted(.relative(presentation: .named)))")
    }
    return parts.joined(separator: ", ")
  }
}

// MARK: - Settings ▸ Account ▸ Sign-in methods (ADR 0047 decision 6, #171, #643)

/// The sheet the Sign-in methods section opens.
enum SeptenaLinkSheet: String, Identifiable {
  case email, apple
  var id: String { rawValue }
}

/// The state of Settings ▸ Account ▸ Sign-in methods. The pane owns it, not
/// the section: a modifier on a `Section` applies to each of its rows (the
/// same trap as a `Group`, see AGENTS.md), so a `.sheet` there was presented
/// once per row and closed again as soon as a row changed.
@MainActor
@Observable
final class SeptenaSignInMethodsModel {
  var linked: BackendLinkedIdentities?
  var loading = false
  var busy = false
  var error: String?
  var status: String?
  var adding: SeptenaLinkSheet?

  func reload() async {
    guard TaskSyncEngine.shared.signedIn else {
      linked = nil
      return
    }
    await SeptenaSignInMethods.shared.refresh()
    loading = true
    error = nil
    defer { loading = false }
    do {
      linked = try await TaskBackendClient.shared.listIdentities()
    } catch {
      self.error = RegistrySignIn.Manage.loadFailed
    }
  }

  func didLink(_ updated: BackendLinkedIdentities) {
    linked = updated
    error = nil
    status = RegistrySignIn.Manage.added
    adding = nil
  }

  func remove(id: String) {
    guard !busy else { return }
    busy = true
    error = nil
    status = nil
    Task { @MainActor in
      defer { busy = false }
      do {
        linked = try await TaskBackendClient.shared.unlinkIdentity(id: id)
        status = RegistrySignIn.Manage.removed
      } catch BackendAuthLinkError.lastMethod {
        error = RegistrySignIn.Manage.lastMethod
      } catch {
        self.error = RegistrySignIn.Manage.removeFailed
      }
    }
  }

  func addOidc(provider: String) {
    guard !busy else { return }
    busy = true
    error = nil
    status = nil
    Task { @MainActor in
      defer { busy = false }
      do {
        let startURL = try await TaskBackendClient.shared.startLinkOidc(provider: provider, returnTo: SeptenaOidcBrowser.callbackURL)
        switch await SeptenaOidcBrowser.run(url: startURL) {
        case .failure:
          error = RegistrySignIn.Manage.addFailed
        case .success(nil):
          return
        case .success(let code?):
          linked = try await TaskBackendClient.shared.redeemOidcLink(code: code)
          status = RegistrySignIn.Manage.added
        }
      } catch BackendAuthLinkError.alreadyLinked {
        error = RegistrySignIn.Manage.alreadyLinked
      } catch {
        self.error = RegistrySignIn.Manage.addFailed
      }
    }
  }
}

extension View {
  /// Hangs the Sign-in methods load and its sheets on the pane's `Form`, a
  /// container that always exists.
  func septenaSignInMethodsHost(_ model: SeptenaSignInMethodsModel) -> some View {
    modifier(SeptenaSignInMethodsHost(model: model))
  }
}

private struct SeptenaSignInMethodsHost: ViewModifier {
  @Bindable var model: SeptenaSignInMethodsModel

  func body(content: Content) -> some View {
    content
      .task(id: TaskSyncEngine.shared.signedIn) { await model.reload() }
      .sheet(item: $model.adding) { sheet in
        switch sheet {
        case .email:
          SeptenaLinkEmailSheet(onLinked: model.didLink) { model.adding = nil }
        case .apple:
          SeptenaLinkAppleSheet(onLinked: model.didLink) { model.adding = nil }
        }
      }
  }
}

struct SeptenaSignInMethodsSection: View {
  let model: SeptenaSignInMethodsModel
  private var sync: TaskSyncEngine { .shared }
  private var available: SeptenaSignInMethods { .shared }

  var body: some View {
    if sync.signedIn {
      Section {
        if model.loading && model.linked == nil {
          ProgressView().controlSize(.small)
        }
        if let linked = model.linked {
          ForEach(linked.identities) { item in
            HStack {
              let iconKey = RegistrySignInMethodId(rawValue: item.provider).flatMap { RegistrySignIn.method($0)?.icon }
              Label { Text(item.label) } icon: { SeptenaSignInMethodIcon(token: iconKey) }
              Spacer()
              if linked.canRemove {
                Button(RegistrySignIn.Manage.remove, role: .destructive) {
                  model.remove(id: item.id)
                }
                .buttonStyle(.borderless)
                .disabled(model.busy)
              }
            }
          }
          if canAddApple {
            Button {
              if SeptenaSignIn.appleAvailable {
                model.adding = .apple
              } else {
                model.addOidc(provider: "apple")
              }
            } label: {
              let name = RegistrySignIn.method(.apple)?.name ?? "Apple"
              Label { Text(RegistrySignIn.Manage.addProvider(provider: name)) } icon: { SeptenaSignInMethodIcon(token: "auth.apple") }
            }
            .disabled(model.busy)
          }
          if canAddOidc(.google) {
            Button { model.addOidc(provider: "google") } label: {
              let name = RegistrySignIn.method(.google)?.name ?? "Google"
              Label { Text(RegistrySignIn.Manage.addProvider(provider: name)) } icon: { SeptenaSignInMethodIcon(token: "auth.google") }
            }
            .disabled(model.busy)
          }
          if canAddOidc(.microsoft) {
            Button { model.addOidc(provider: "microsoft") } label: {
              let name = RegistrySignIn.method(.microsoft)?.name ?? "Microsoft"
              Label { Text(RegistrySignIn.Manage.addProvider(provider: name)) } icon: { SeptenaSignInMethodIcon(token: "auth.microsoft") }
            }
            .disabled(model.busy)
          }
          if available.serverEntry(for: .email) != nil {
            Button { model.adding = .email } label: {
              Label(RegistrySignIn.Manage.addEmail, systemImage: RegistryIcons.sfSymbols["auth.email"] ?? "envelope")
            }
            .disabled(model.busy)
          }
        }
        if let error = model.error {
          Text(error).font(.caption).foregroundStyle(OverdueRed.color)
        }
        if let status = model.status {
          Text(status).font(.caption).foregroundStyle(.secondary)
        }
      } header: {
        Text(RegistrySignIn.Manage.heading)
      } footer: {
        Text(RegistrySignIn.Manage.footer)
      }
    }
  }

  private var linkedProviders: Set<String> {
    Set((model.linked?.identities ?? []).map(\.provider))
  }

  private var canAddApple: Bool {
    !linkedProviders.contains("apple") && (SeptenaSignIn.appleAvailable || available.serverEntry(for: .apple)?.web == true)
  }

  private func canAddOidc(_ id: RegistrySignInMethodId) -> Bool {
    !linkedProviders.contains(id.rawValue) && available.serverEntry(for: id)?.web == true
  }
}

/// The frame of the add-method sheets: a standard titled sheet with Cancel
/// and the primary action in the toolbar, and a grouped form for content.
private struct SeptenaLinkSheetFrame<Content: View>: View {
  let title: String
  var primaryTitle: String?
  var primaryEnabled = true
  var working = false
  var onPrimary: () -> Void = {}
  let onCancel: () -> Void
  @ViewBuilder var content: Content

  var body: some View {
    NavigationStack {
      Form { content }
        .formStyle(.grouped)
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(RegistrySignIn.Manage.cancel, role: .cancel, action: onCancel)
          }
          if let primaryTitle {
            ToolbarItem(placement: .confirmationAction) {
              if working {
                ProgressView().controlSize(.small)
              } else {
                Button(primaryTitle, action: onPrimary)
                  .disabled(!primaryEnabled)
              }
            }
          }
        }
    }
    .interactiveDismissDisabled(working)
    #if os(macOS)
    .frame(width: 420, height: 260)
    #else
    .presentationDetents([.medium, .large])
    #endif
  }
}

private struct SeptenaLinkAppleSheet: View {
  let onLinked: (BackendLinkedIdentities) -> Void
  let onCancel: () -> Void
  @Environment(\.colorScheme) private var colorScheme
  @State private var rawNonce: String?
  @State private var working = false
  @State private var error: String?

  var body: some View {
    let appleName = RegistrySignIn.method(.apple)?.name ?? "Apple"
    SeptenaLinkSheetFrame(title: RegistrySignIn.Manage.addProvider(provider: appleName),
                          working: working, onCancel: onCancel) {
      Section {
        SignInWithAppleButton(.continue) { request in
          rawNonce = SeptenaSignIn.prepare(request)
        } onCompletion: { result in
          handleApple(result)
        }
        .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
        .frame(height: 44)
        .disabled(working)
      } footer: {
        VStack(alignment: .leading, spacing: 6) {
          Text(RegistrySignIn.Manage.addAppleDetail)
          if let error { Text(error).foregroundStyle(OverdueRed.color) }
        }
      }
    }
  }

  private func handleApple(_ result: Result<ASAuthorization, Error>) {
    switch result {
    case .failure(let err):
      if (err as? ASAuthorizationError)?.code == .canceled { return }
      error = err.localizedDescription
    case .success(let auth):
      guard let credential = auth.credential as? ASAuthorizationAppleIDCredential,
            let data = credential.identityToken,
            let token = String(data: data, encoding: .utf8),
            let rawNonce else {
        error = RegistrySignIn.Manage.addFailed
        return
      }
      working = true
      error = nil
      Task { @MainActor in
        defer { working = false; self.rawNonce = nil }
        do {
          let updated = try await TaskBackendClient.shared.linkApple(identityToken: token, rawNonce: rawNonce)
          onLinked(updated)
        } catch BackendAuthLinkError.alreadyLinked {
          error = RegistrySignIn.Manage.alreadyLinked
        } catch {
          self.error = RegistrySignIn.Manage.addFailed
        }
      }
    }
  }
}

/// Add email: the address, then the emailed code. The same two steps as
/// email sign-in (`SeptenaEmailSignInForm`), in a standard form sheet.
private struct SeptenaLinkEmailSheet: View {
  let onLinked: (BackendLinkedIdentities) -> Void
  let onCancel: () -> Void

  private enum Field: Hashable { case email, code }

  @State private var email = ""
  @State private var sentTo: String?
  @State private var code = ""
  @State private var codeLength = 6
  @State private var working = false
  @State private var error: String?
  @FocusState private var focus: Field?

  var body: some View {
    SeptenaLinkSheetFrame(
      title: RegistrySignIn.Manage.addEmail,
      primaryTitle: sentTo == nil ? RegistrySignIn.Email.sendCode : RegistrySignIn.Manage.addEmail,
      primaryEnabled: sentTo == nil
        ? !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        : code.count == codeLength,
      working: working,
      onPrimary: primary,
      onCancel: onCancel
    ) {
      if let sentTo {
        Section {
          TextField(RegistrySignIn.Email.codeLabel, text: $code,
                    prompt: Text(String(repeating: "0", count: codeLength)))
            .textContentType(.oneTimeCode)
            #if os(iOS)
            .keyboardType(.numberPad)
            #endif
            .autocorrectionDisabled()
            .font(.title3.monospacedDigit())
            .focused($focus, equals: .code)
            .task(id: working) { if !working { focus = .code } }
            .onSubmit(primary)
            .onChange(of: code) { _, value in
              let digits = String(value.filter { ("0"..."9").contains($0) }.prefix(codeLength))
              if digits != value { code = digits }
            }
            .disabled(working)
        } footer: {
          footer(RegistrySignIn.Email.codeSent(email: sentTo))
        }
        Section {
          Button(RegistrySignIn.Email.resend) { send(to: sentTo) }
          Button(RegistrySignIn.Email.differentEmail, action: useDifferentEmail)
        }
        .disabled(working)
      } else {
        Section {
          TextField(RegistrySignIn.Email.emailLabel, text: $email,
                    prompt: Text(RegistrySignIn.Email.emailPlaceholder))
            .textContentType(.emailAddress)
            #if os(iOS)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
            .focused($focus, equals: .email)
            .onSubmit(primary)
            .disabled(working)
        } footer: {
          footer(nil)
        }
      }
    }
    .onAppear { focus = sentTo == nil ? .email : .code }
  }

  @ViewBuilder
  private func footer(_ line: String?) -> some View {
    if line != nil || error != nil {
      VStack(alignment: .leading, spacing: 6) {
        if let line { Text(line) }
        if let error { Text(error).foregroundStyle(OverdueRed.color) }
      }
    }
  }

  private func primary() {
    if let sentTo { verify(sentTo) } else { send(to: email) }
  }

  private func send(to raw: String) {
    let address = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !working else { return }
    guard SeptenaEmailSignInForm.isPlausibleEmail(address) else {
      error = RegistrySignIn.Errors.invalidEmail
      return
    }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      do {
        let sent = try await TaskBackendClient.shared.startLinkEmail(email: address)
        codeLength = sent.codeLength
        sentTo = address
        code = ""
        // The code field focuses itself once drawn and enabled (#1254).
      } catch BackendEmailSignInError.invalidRequest {
        error = RegistrySignIn.Errors.invalidEmail
      } catch BackendEmailSignInError.rateLimited {
        error = RegistrySignIn.Errors.rateLimited
      } catch {
        self.error = RegistrySignIn.Errors.network
      }
    }
  }

  private func verify(_ address: String) {
    guard code.count == codeLength, !working else { return }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      do {
        let updated = try await TaskBackendClient.shared.verifyLinkEmail(email: address, code: code)
        onLinked(updated)
      } catch BackendAuthLinkError.alreadyLinked {
        error = RegistrySignIn.Manage.alreadyLinked
      } catch BackendEmailSignInError.wrongCode(let left) where left > 0 {
        code = ""
        error = RegistrySignIn.Errors.wrongCode(count: left)
        focus = .code
      } catch BackendEmailSignInError.wrongCode, BackendEmailSignInError.tooManyAttempts {
        error = RegistrySignIn.Errors.tooManyTries
      } catch BackendEmailSignInError.expired {
        error = RegistrySignIn.Errors.codeExpired
      } catch {
        self.error = RegistrySignIn.Errors.network
      }
    }
  }

  private func useDifferentEmail() {
    sentTo = nil
    code = ""
    error = nil
    focus = .email
  }
}

// MARK: - Delete account

/// Settings ▸ Account: the in-app account deletion the App Store requires.
/// Draws nothing while signed out (there is no account on this device to
/// delete). The confirmation is a plain window sheet that lists what goes;
/// Cancel is the default button, so Return never deletes.
struct SeptenaDeleteAccountSection: View {
  private var sync: TaskSyncEngine { .shared }
  @State private var confirming = false

  var body: some View {
    if sync.signedIn {
      Section {
        Button(role: .destructive) {
          confirming = true
        } label: {
          Label(RegistrySettings.copy("delete_account", "button"), systemImage: "trash")
        }
        // On the button, not the Section: a Section's modifiers fan out to
        // its rows.
        .sheet(isPresented: $confirming) {
          SeptenaDeleteAccountSheet()
        }
      } footer: {
        Text(RegistrySettings.copy("delete_account", "footer"))
      }
    }
  }
}

private struct SeptenaDeleteAccountSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var working = false
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(RegistrySettings.copy("delete_account", "title"))
        .font(.title2.weight(.semibold))
      Text(RegistrySettings.copy("delete_account", "intro"))
      VStack(alignment: .leading, spacing: 6) {
        Label(RegistrySettings.copy("delete_account", "tasks"), systemImage: "checklist")
        Label(RegistrySettings.copy("delete_account", "attachments"), systemImage: "paperclip")
        Label(RegistrySettings.copy("delete_account", "conversations"), systemImage: "bubble.left.and.text.bubble.right")
        Label(RegistrySettings.copy("delete_account", "settings"), systemImage: "gearshape")
      }
      .padding(.leading, 4)
      Text(RegistrySettings.copy("delete_account", "consequence"))
      if let error {
        Text(error).font(.callout).foregroundStyle(OverdueRed.color)
      }
      #if os(iOS)
      Spacer(minLength: 0)
      #endif
      HStack {
        if working { ProgressView().controlSize(.small) }
        Spacer()
        Button("Cancel") { dismiss() }
          .keyboardShortcut(.defaultAction)
          .disabled(working)
        Button(RegistrySettings.copy("delete_account", "button"), role: .destructive) { delete() }
          .disabled(working)
      }
    }
    .padding(24)
    #if os(macOS)
    .frame(width: 420)
    #else
    .presentationDetents([.medium])
    #endif
    .interactiveDismissDisabled(working)
  }

  private func delete() {
    working = true
    error = nil
    Task { @MainActor in
      do {
        try await TaskSyncEngine.shared.deleteAccount()
        dismiss()
        // The engine posts `septenaAccountEnded`: the app resets the first
        // run and shows the welcome (`SeptenaLaunch.observeAccountEnded`).
      } catch {
        let detail = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        self.error = "\(RegistrySettings.copy("delete_account", "failed")) \(detail)"
        working = false
      }
    }
  }
}

// MARK: - AppKit (the macOS shell's Today list)

#if os(macOS)
/// The sign-in screen as a sheet on the AppKit shell's main window (the Today
/// notice's button and Return on the selected notice).
@MainActor
enum SeptenaSignInWindow {
  private static var sheet: NSWindow?

  static func present(start: SeptenaSignInStep = .methods) {
    guard sheet == nil, let parent = SeptenaKitWindowController.existing?.window else { return }
    let host = NSHostingController(rootView: SeptenaSignInScreen(start: start) { dismiss() })
    let window = KitHostingWindow(hosting: host, chrome: .plain)
    window.title = RegistrySignIn.Copy.heading
    window.styleMask = [.titled]
    sheet = window
    parent.beginSheet(window)
  }

  private static func dismiss() {
    guard let window = sheet else { return }
    window.sheetParent?.endSheet(window)
    sheet = nil
  }
}
#endif
