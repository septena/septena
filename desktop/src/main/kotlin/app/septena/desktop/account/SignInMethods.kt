package app.septena.desktop.account

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistrySignInMethodIds
import app.septena.core.stringValue
import app.septena.transport.AuthMethodEntry
import app.septena.transport.SeptenaAuthClient
import app.septena.ui.registryPlural
import app.septena.desktop.platform.DesktopHost
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** The methods the desktop draws itself (sign-in.json flow `native`). */
private val DESKTOP_IMPLEMENTED = setOf(RegistrySignInMethodIds.EMAIL, RegistrySignInMethodIds.DEVICE)

/** The provider rows (sign-in.json flow `web`): the system browser, back through `septena://auth/callback`. */
val PROVIDER_METHOD_IDS = setOf(RegistrySignInMethodIds.APPLE, RegistrySignInMethodIds.GOOGLE, RegistrySignInMethodIds.MICROSOFT)

/** An answer from `GET /v1/auth/methods` later than this counts as a failure: device approval only. */
private const val METHODS_TIMEOUT_MS = 10_000L

/** The auth client for this desktop: the host's identity labels every request. */
fun desktopAuthClient(host: DesktopHost, clientVersion: String): SeptenaAuthClient =
    SeptenaAuthClient(clientVersion, identity = host.identity)

private val signInRegistry: JsonValue.ObjectValue
    get() = RegistryCatalog.document("sign-in")

private fun signInMethod(id: String): JsonValue.ObjectValue? =
    (signInRegistry.fields["methods"] as? JsonValue.ArrayValue)?.values
        ?.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id } as? JsonValue.ObjectValue

/** sign-in.json `order.<platform>`, without the methods whose flow on [platform] is `none`. */
internal fun signInRegistryOrder(platform: String): List<String> {
    val order = (signInRegistry.fields["order"] as? JsonValue.ObjectValue)?.fields?.get(platform) as? JsonValue.ArrayValue
    return order?.values.orEmpty().mapNotNull { it.stringValue() }.filter { id ->
        val flow = (signInMethod(id)?.fields?.get("flows") as? JsonValue.ObjectValue)?.fields?.get(platform).stringValue()
        flow != null && flow != "none"
    }
}

/**
 * The methods the sign-in screen shows, in registry order: the registry offers it on [platform], the server
 * has it on ([serverEntries] from `GET /v1/auth/methods`), and the desktop implements it. A provider shows
 * when the server lists it with `web` and [providers] is true (this copy can receive the browser's return).
 * A failed answer (null) or an empty result shows device approval only. Same rule as Android
 * `visibleSignInMethodsFromEntries`.
 */
fun desktopSignInMethods(platform: String, serverEntries: List<AuthMethodEntry>?, providers: Boolean = false): List<String> {
    val order = signInRegistryOrder(platform)
    val fallback = order.filter { it == RegistrySignInMethodIds.DEVICE }
    if (serverEntries == null) return fallback
    val byId = serverEntries.associateBy { it.id }
    return order.filter { id ->
        val entry = byId[id] ?: return@filter false
        when (id) {
            in PROVIDER_METHOD_IDS -> providers && entry.web
            in DESKTOP_IMPLEMENTED -> true
            else -> false
        }
    }.ifEmpty { fallback }
}

/** Asks the server which methods are on, then [desktopSignInMethods]. Never throws for a network failure. */
suspend fun loadDesktopSignInMethods(auth: SeptenaAuthClient, platform: String, providers: Boolean = false): List<String> {
    val entries = try {
        withTimeoutOrNull(METHODS_TIMEOUT_MS) { auth.signInMethodEntries() }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
    return desktopSignInMethods(platform, entries, providers)
}

private fun localized(text: String, languageTag: String): String = RegistryCatalog.localizedString(text, languageTag) ?: text

/** A string from sign-in.json at [path], localized; empty when missing. */
fun signInText(languageTag: String, vararg path: String): String {
    var node: JsonValue? = signInRegistry
    for (key in path) node = (node as? JsonValue.ObjectValue)?.fields?.get(key)
    return node.stringValue()?.let { localized(it, languageTag) }.orEmpty()
}

/** A provider's display name (sign-in.json `methods[].name`), for `existingAccount` `{provider}`. */
fun signInMethodName(id: String): String =
    signInMethod(id)?.fields?.get("name").stringValue() ?: id.replaceFirstChar { it.uppercase() }

/** The icon token of [id] (sign-in.json `methods[].icon`), such as `auth.google`. */
fun signInMethodIcon(id: String): String? = signInMethod(id)?.fields?.get("icon").stringValue()

/** A method's button title (sign-in.json `methods[].title`), localized. */
fun signInMethodTitle(id: String, languageTag: String): String =
    signInMethod(id)?.fields?.get("title").stringValue()?.let { localized(it, languageTag) }.orEmpty()

/** One line of surfaces.json `deviceSignIn.copy` by id, localized. The same copy Android and Apple show. */
fun deviceSignInCopy(id: String, languageTag: String): String {
    val block = RegistryCatalog.document("surfaces").fields["deviceSignIn"] as? JsonValue.ObjectValue
    val entries = (block?.fields?.get("copy") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id } as? JsonValue.ObjectValue
    return entry?.fields?.get("label").stringValue()?.let { localized(it, languageTag) }.orEmpty()
}

/** The text for a sign-in error, from sign-in.json `errors`, localized. */
fun signInErrorText(error: SignInError, languageTag: String): String = when (error) {
    SignInError.InvalidEmail -> signInText(languageTag, "errors", "invalidEmail")
    is SignInError.WrongCode -> {
        val forms = (signInRegistry.fields["errors"] as? JsonValue.ObjectValue)?.fields?.get("wrongCode") as? JsonValue.ObjectValue
        forms?.let { registryPlural(it, error.attemptsLeft, languageTag) }.orEmpty()
    }
    SignInError.TooManyTries -> signInText(languageTag, "errors", "tooManyTries")
    SignInError.CodeExpired -> signInText(languageTag, "errors", "codeExpired")
    SignInError.RateLimited -> signInText(languageTag, "errors", "rateLimited")
    SignInError.Network -> signInText(languageTag, "errors", "network")
}

/** The text for a device approval outcome, from surfaces.json `deviceSignIn`; null for a state with no line. */
fun deviceApprovalText(state: DeviceApprovalState, languageTag: String): String? = when (state) {
    DeviceApprovalState.Requesting -> deviceSignInCopy("generating", languageTag)
    is DeviceApprovalState.ShowingCode -> deviceSignInCopy("approve", languageTag)
    DeviceApprovalState.Expired -> deviceSignInCopy("expired", languageTag)
    DeviceApprovalState.Declined -> deviceSignInCopy("declined", languageTag)
    DeviceApprovalState.Unreachable -> deviceSignInCopy("unreachable", languageTag)
    DeviceApprovalState.Idle, DeviceApprovalState.Cancelled, is DeviceApprovalState.SignedIn -> null
}
