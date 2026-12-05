package app.septena.windows.account

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySignInMethodIds
import app.septena.core.stringValue
import app.septena.transport.AuthMethodEntry
import app.septena.transport.EmailStartResult
import app.septena.transport.EmailVerifyResult
import app.septena.transport.OidcRedeemResult
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** The methods the desktop shell can run: the web OIDC providers, an email code, device approval. */
private val IMPLEMENTED_METHODS = setOf(
    RegistrySignInMethodIds.APPLE,
    RegistrySignInMethodIds.GOOGLE,
    RegistrySignInMethodIds.MICROSOFT,
    RegistrySignInMethodIds.EMAIL,
    RegistrySignInMethodIds.DEVICE,
)

/** The providers that sign in through the web OIDC flow (`/v1/auth/oidc/<provider>/start`). */
private val OIDC_PROVIDER_IDS = setOf(
    RegistrySignInMethodIds.APPLE,
    RegistrySignInMethodIds.GOOGLE,
    RegistrySignInMethodIds.MICROSOFT,
)

/** The app return URL the server accepts for a native client (backend/src/api/oidc.ts). */
internal const val OIDC_CALLBACK_URL = "septena://auth/callback"

/**
 * Every way in this client offers (ADR 0047, docs/SIGN_IN_SURFACES_SPEC.md §3). The registry owns
 * the order and the copy; `GET /v1/auth/methods` says which methods the server has turned on; a
 * method this build cannot run is left out. A failed or empty answer shows device approval only,
 * which every server has.
 */
internal fun visibleSignInMethods(
    serverEntries: List<AuthMethodEntry>?,
    platform: String = RegistryPlatformIds.WINDOWS,
): List<String> {
    val order = signInRegistryOrder(platform)
    val fallback = order.filter { it == RegistrySignInMethodIds.DEVICE }
    if (serverEntries == null) return fallback
    val byId = serverEntries.associateBy { it.id }
    return order.filter { id ->
        if (id !in IMPLEMENTED_METHODS) return@filter false
        val entry = byId[id] ?: return@filter false
        if (id in OIDC_PROVIDER_IDS) entry.web else true
    }.ifEmpty { fallback }
}

/** sign-in.json `order.<platform>` without the methods whose flow on that platform is `none`. */
internal fun signInRegistryOrder(platform: String = RegistryPlatformIds.WINDOWS): List<String> {
    val registry = RegistryCatalog.document("sign-in")
    val order = (registry.fields["order"] as? JsonValue.ObjectValue)?.fields?.get(platform) as? JsonValue.ArrayValue
    return order?.values.orEmpty().mapNotNull { it.stringValue() }.filter { id ->
        val flow = (signInMethod(id)?.fields?.get("flows") as? JsonValue.ObjectValue)?.fields?.get(platform).stringValue()
        flow != null && flow != "none"
    }
}

/** One method row of sign-in.json `methods`, or null when the registry does not list it. */
internal fun signInMethod(id: String): JsonValue.ObjectValue? =
    (RegistryCatalog.document("sign-in").fields["methods"] as? JsonValue.ArrayValue)?.values
        ?.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue

/** A method's button title (sign-in.json `methods[].title`), localized. */
internal fun signInMethodTitle(id: String, languageTag: String): String =
    registryText(signInMethod(id)?.fields?.get("title").stringValue(), languageTag)

/** A method's display name (sign-in.json `methods[].name`), localized; empty for email and device. */
internal fun signInMethodName(id: String, languageTag: String): String =
    registryText(signInMethod(id)?.fields?.get("name").stringValue(), languageTag)

/** A string from sign-in.json at [path] (object keys), localized; empty when missing. */
internal fun signInText(languageTag: String, vararg path: String): String {
    var node: JsonValue? = RegistryCatalog.document("sign-in")
    for (key in path) node = (node as? JsonValue.ObjectValue)?.fields?.get(key)
    return registryText(node.stringValue(), languageTag)
}

/** sign-in.json `errors.wrongCode`, with the plural form for [count] tries left. */
internal fun signInWrongCode(count: Int, languageTag: String): String {
    val wrong = RegistryCatalog.document("sign-in").let { document ->
        (document.fields["errors"] as? JsonValue.ObjectValue)?.fields?.get("wrongCode")
    } as? JsonValue.ObjectValue
    val other = registryText(wrong?.fields?.get("other").stringValue(), languageTag)
    val one = registryText(wrong?.fields?.get("one").stringValue(), languageTag)
    val form = if (count == 1 && one.isNotEmpty()) one else other
    return form.replace("{count}", count.toString())
}

/** A localized registry string (the English text is the key); empty for null. */
internal fun registryText(english: String?, languageTag: String): String =
    english?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()

/** The address check before a code is asked for; the server checks again. */
internal fun looksLikeEmail(text: String): Boolean {
    val at = text.indexOf('@')
    return at > 0 && at == text.lastIndexOf('@') && text.none(Char::isWhitespace) &&
        text.indexOf('.', at + 2) in (at + 2) until text.length - 1
}

/**
 * The desktop sign-in flows over [SeptenaAuthClient]: the method list, an email code, device
 * approval and the web OIDC providers, each ending in a session [DesktopCredentials.adopt] stores.
 */
internal class DesktopSignIn(
    private val auth: SeptenaAuthClient,
    private val credentials: DesktopCredentials,
) {
    /** The server's methods, or null when the answer failed or took too long. */
    suspend fun methodEntries(): List<AuthMethodEntry>? = try {
        withTimeoutOrNull(METHODS_TIMEOUT_MS) { auth.signInMethodEntries() }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    suspend fun startEmail(email: String): EmailStartResult = auth.startEmail(email)

    suspend fun verifyEmail(email: String, code: String): EmailVerifyResult = auth.verifyEmail(email, code)

    /** The browser URL that starts web OIDC sign-in with [provider] and returns to the app. */
    fun oidcStartUrl(provider: String): String = auth.oidcStartUrl(provider, OIDC_CALLBACK_URL)

    /** Trades the one-time code the browser handed back for a session, or the collision step. */
    suspend fun redeemOidc(code: String): OidcRedeemResult = auth.redeemOidcSignIn(code)

    /** Finishes a no-silent-linking collision step with the emailed code (ADR 0047 decision 5). */
    suspend fun completeCollisionLink(linkToken: String, code: String): EmailVerifyResult =
        auth.completeCollisionLink(linkToken, code)

    suspend fun adopt(tokens: SessionTokens) = credentials.adopt(tokens)

    private companion object {
        const val METHODS_TIMEOUT_MS = 10_000L
    }
}
