import AuthenticationServices
import CryptoKit
import Foundation

// Sign-in for the Microsoft To Do importer (#52): OAuth 2.0 authorization code
// with PKCE, a public client, personal Microsoft accounts (`consumers`), the
// one read-only scope `Tasks.Read`. No refresh token is asked for
// (`offline_access` is not requested): the access token only has to last for
// one import, and the app drops it after the read. Septena's server is not
// involved. The client id comes from `MicrosoftToDoConfig`.

enum MicrosoftToDoSignInError: LocalizedError {
  case notConfigured
  case cancelled
  case refused(String)
  case badResponse

  var errorDescription: String? {
    switch self {
    case .notConfigured:
      return String(localized: "Microsoft sign-in is not set up in this build.")
    case .cancelled:
      return nil
    case .refused(let reason):
      return String(localized: "Microsoft did not sign you in (\(reason)). Try again.")
    case .badResponse:
      return String(localized: "Microsoft sent an answer Septena could not read. Try again.")
    }
  }
}

@MainActor
final class MicrosoftToDoSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
  static let authorizeURL = URL(string: "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize")!
  static let tokenURL = URL(string: "https://login.microsoftonline.com/consumers/oauth2/v2.0/token")!
  static let scope = "https://graph.microsoft.com/Tasks.Read"

  private var session: ASWebAuthenticationSession?

  /// Opens the Microsoft sign-in sheet and returns an access token.
  static func accessToken() async throws -> String {
    guard let clientID = MicrosoftToDoConfig.clientID else { throw MicrosoftToDoSignInError.notConfigured }
    let verifier = Self.randomURLSafe(byteCount: 48)
    let state = Self.randomURLSafe(byteCount: 16)
    let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))

    var authorize = URLComponents(url: authorizeURL, resolvingAgainstBaseURL: false)!
    authorize.queryItems = [
      URLQueryItem(name: "client_id", value: clientID),
      URLQueryItem(name: "response_type", value: "code"),
      URLQueryItem(name: "redirect_uri", value: MicrosoftToDoConfig.redirectURI),
      URLQueryItem(name: "response_mode", value: "query"),
      URLQueryItem(name: "scope", value: scope),
      URLQueryItem(name: "state", value: state),
      URLQueryItem(name: "code_challenge", value: challenge),
      URLQueryItem(name: "code_challenge_method", value: "S256"),
      URLQueryItem(name: "prompt", value: "select_account"),
    ]
    let callback = try await MicrosoftToDoSignIn().run(url: authorize.url!)
    let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
    if let error = items.first(where: { $0.name == "error" })?.value {
      throw error == "access_denied" ? MicrosoftToDoSignInError.cancelled : MicrosoftToDoSignInError.refused(error)
    }
    guard items.first(where: { $0.name == "state" })?.value == state,
          let code = items.first(where: { $0.name == "code" })?.value else {
      throw MicrosoftToDoSignInError.badResponse
    }

    var request = URLRequest(url: tokenURL)
    request.httpMethod = "POST"
    request.timeoutInterval = 60
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    var form = URLComponents()
    form.queryItems = [
      URLQueryItem(name: "client_id", value: clientID),
      URLQueryItem(name: "grant_type", value: "authorization_code"),
      URLQueryItem(name: "code", value: code),
      URLQueryItem(name: "redirect_uri", value: MicrosoftToDoConfig.redirectURI),
      URLQueryItem(name: "code_verifier", value: verifier),
      URLQueryItem(name: "scope", value: scope),
    ]
    request.httpBody = Data((form.percentEncodedQuery ?? "").utf8)
    let (data, response) = try await URLSession.shared.data(for: request)
    let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    guard (response as? HTTPURLResponse)?.statusCode == 200, let token = body?["access_token"] as? String else {
      throw MicrosoftToDoSignInError.refused((body?["error"] as? String) ?? "token")
    }
    return token
  }

  private func run(url: URL) async throws -> URL {
    try await withCheckedThrowingContinuation { continuation in
      let auth = ASWebAuthenticationSession(url: url, callbackURLScheme: MicrosoftToDoConfig.redirectScheme) { [weak self] callbackURL, error in
        self?.session = nil
        if let error {
          let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
          continuation.resume(throwing: cancelled ? MicrosoftToDoSignInError.cancelled : error)
        } else if let callbackURL {
          continuation.resume(returning: callbackURL)
        } else {
          continuation.resume(throwing: MicrosoftToDoSignInError.badResponse)
        }
      }
      auth.presentationContextProvider = self
      // The user may sign in with another Microsoft account than the browser's.
      auth.prefersEphemeralWebBrowserSession = true
      session = auth
      if !auth.start() {
        session = nil
        continuation.resume(throwing: MicrosoftToDoSignInError.badResponse)
      }
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    SeptenaOidcBrowser.anchor()
  }

  private static func randomURLSafe(byteCount: Int) -> String {
    base64URL(Data((0..<byteCount).map { _ in UInt8.random(in: 0...255) }))
  }

  private static func base64URL(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}
