package app.septena.android.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.booleanValue
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.transport.AccessHttpException
import app.septena.transport.AccountEntitlement
import app.septena.transport.EntitlementRow
import app.septena.android.billing.PlayBilling
import android.app.Activity
import android.content.Context
import androidx.compose.ui.platform.LocalContext
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskCardSlice
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Date
import java.util.Locale

/** The account's plan, as the server reports it (ADR 0010, ADR 0023). Same cases as iOS `PlanStatus.Plan`. */
internal sealed interface AccountPlan {
    /** No account on this device: the full app, local only. */
    data object Device : AccountPlan

    /** Signed in, no active entitlement. */
    data class Free(val lapsed: Boolean) : AccountPlan

    /**
     * An active entitlement; [paidThroughMs] is null for a grant with no expiry. Pro
     * (ADR 0045) has every Plus limit or more, so only the words differ.
     */
    data class Plus(val paidThroughMs: Long?, val source: String, val isPro: Boolean = false) : AccountPlan
}

/** Reads the plan from `GET /v1/entitlement`. The server decides access; this only reads its answer. */
internal class PlanSettingsModel(private val graph: AndroidAppGraph) {
    /** Null until the first answer. Views show nothing for an unknown plan rather than guess. */
    var plan by mutableStateOf<AccountPlan?>(null)
        private set
    var deviceLimit by mutableStateOf<Int?>(null)
        private set
    var deviceNotSyncing by mutableStateOf(false)
        private set
    var enforced by mutableStateOf(false)
        private set
    var attachmentsGb by mutableStateOf<Double?>(null)
        private set
    /**
     * The plan's memory window in days (ADR 0075), only while the server enforces it; null
     * when the plan remembers everything. The Logbook hides finished work older than it.
     */
    var memoryDays by mutableStateOf<Int?>(null)
        private set
    var claimError by mutableStateOf<String?>(null)
        private set
    var claimingDevice by mutableStateOf(false)
        private set
    /** The server's entitlement rows: where each plan was bought (#176, #43). */
    var rows by mutableStateOf<List<EntitlementRow>>(emptyList())
        private set
    /** The price id a purchase is running for; null when none. */
    var buying by mutableStateOf<String?>(null)
        private set
    var buyNote by mutableStateOf<String?>(null)
        private set
    /** True while Restore Purchases runs. */
    var restoring by mutableStateOf(false)
        private set
    /**
     * The store's free week per yearly product id (ADR 0091 §4), only for a person Google Play
     * says is eligible. Empty until [loadIntroOffers] answers, and in a copy without Play Billing.
     */
    var introOffers by mutableStateOf<Map<String, PlayBilling.IntroOffer>>(emptyMap())
        private set

    /** Asks Google Play which yearly products offer this person the free week. */
    suspend fun loadIntroOffers(context: Context, productIds: List<String>) {
        if (!PlayBilling.available(context)) return
        val userId = graph.credentials.userId.value ?: return
        introOffers = productIds.mapNotNull { id -> PlayBilling.introOffer(context, userId, id)?.let { id to it } }.toMap()
    }

    suspend fun refresh(signedIn: Boolean) {
        if (!signedIn) {
            plan = AccountPlan.Device
            deviceLimit = null
            deviceNotSyncing = false
            enforced = false
            attachmentsGb = null
            memoryDays = null
            claimError = null
            rows = emptyList()
            return
        }
        try {
            val answer = graph.access.entitlement()
            plan = accountPlan(answer)
            deviceLimit = answer.deviceLimit
            deviceNotSyncing = answer.enforced && answer.deviceSyncing == false && plan is AccountPlan.Free
            enforced = answer.enforced
            attachmentsGb = answer.attachmentsGb
            memoryDays = answer.memoryDays.takeIf { answer.enforced }
            rows = answer.rows
        } catch (failure: Exception) {
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            // A failed read keeps the last known plan (iOS `PlanStatus.refresh`).
        }
    }

    /**
     * Buys one registry price (#176, #43). A copy that Google Play installed
     * buys through Play Billing; a sideloaded copy opens web checkout in the
     * browser ([openUrl]). The server decides the plan, so a purchase ends
     * with a refresh, never a local plan change.
     */
    suspend fun buy(activity: Activity, priceId: String, productId: String, isPass: Boolean, languageTag: String, openUrl: (String) -> Unit) {
        if (buying != null) return
        buying = priceId
        buyNote = null
        try {
            if (PlayBilling.available(activity)) {
                val passProduct = plansText(languageTag, "pass", "productId")
                val subs = rows.filter { it.active && it.source in PAID_SOURCES && it.productId != passProduct }
                // A subscription from another store changes there (ADR 0026: no second bill).
                if (!isPass && subs.any { it.source != "google" }) {
                    buyNote = plansText(languageTag, "paywall", "upgradeElsewhere")
                    return
                }
                val userId = graph.credentials.userId.value ?: return
                val replacing = if (isPass) null else subs.firstOrNull { it.source == "google" }?.productId
                val withIntroOffer = !isPass && productId in introOffers
                when (PlayBilling.purchase(activity, userId, productId, replacing, withIntroOffer)) {
                    PlayBilling.Outcome.BOUGHT -> {
                        runCatching { withContext(Dispatchers.IO) { graph.access.syncPurchases() } }
                        refresh(signedIn = true)
                        // A bought free week is used: the offer is gone for this person.
                        introOffers = emptyMap()
                    }
                    PlayBilling.Outcome.CANCELLED -> Unit
                    PlayBilling.Outcome.FAILED -> buyNote = plansText(languageTag, "paywall", "failed")
                }
            } else {
                openUrl(withContext(Dispatchers.IO) { graph.access.webCheckoutUrl(priceId) })
            }
        } catch (failure: Exception) {
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            buyNote = when ((failure as? AccessHttpException)?.errorCode) {
                "owned_elsewhere" -> plansText(languageTag, "paywall", "upgradeElsewhere")
                "owned_web" -> plansText(languageTag, "paywall", "ownedWeb")
                else -> plansText(languageTag, "paywall", "failed")
            }
        } finally {
            buying = null
        }
    }

    /**
     * Restore Purchases (Apple `PlusStore.restore`): hands this Google account's Play purchases to
     * RevenueCat under the Septena account, asks the server to pull them, and reads the plan again.
     * As on Apple, the plan the server answers is the result; a failure keeps the plan it had.
     */
    suspend fun restore(context: Context) {
        if (restoring) return
        val userId = graph.credentials.userId.value ?: return
        restoring = true
        buyNote = null
        try {
            if (PlayBilling.restore(context, userId)) {
                runCatching { withContext(Dispatchers.IO) { graph.access.syncPurchases() } }
            }
            refresh(signedIn = true)
        } finally {
            restoring = false
        }
    }

    /** The product id of the account's active Google Play subscription, for Manage Subscription; null when none. */
    fun playSubscriptionProduct(languageTag: String): String? {
        val passProduct = plansText(languageTag, "pass", "productId")
        return rows.firstOrNull { it.active && it.source == "google" && it.productId != null && it.productId != passProduct }?.productId
    }

    suspend fun claimSyncDevice(languageTag: String): Boolean {
        if (claimingDevice) return false
        claimingDevice = true
        claimError = null
        return try {
            graph.access.claimSyncDevice()
            refresh(signedIn = true)
            graph.sync.requestSync()
            true
        } catch (failure: Exception) {
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            val msg = (failure as? AccessHttpException)?.serverMessage
            claimError = msg ?: plansText(languageTag, "paywall", "syncThisDeviceFailed")
            false
        } finally {
            claimingDevice = false
        }
    }

    val isPro: Boolean get() = (plan as? AccountPlan.Plus)?.isPro == true

    /**
     * The account is on Pro: the plan mark, the plan page's title and the account card name Pro
     * (web `currentTier`, Apple `PlanStatus.isPro`).
     */
    val isProTier: Boolean get() = isPro

    val isPlus: Boolean get() = plan is AccountPlan.Plus

    /** The account's plan includes file sync (`PlanStatus.fileSyncInPlan` on Apple); null while loading. */
    val fileSyncInPlan: Boolean?
        get() = if (plan == null) null else if (isPlus) true else attachmentsGb?.let { it > 0.0 } ?: false

    val showsFileSyncUpsell: Boolean get() = fileSyncInPlan == false

    /**
     * A signed-in account whose plan has no synced files adds no file (ADR 0092 §1, always on):
     * the add-file control shows the plan notice instead. Local mode keeps device-only files.
     */
    val addsNoFiles: Boolean get() = plan != null && plan != AccountPlan.Device && fileSyncInPlan == false

    val attachmentsAllowed: Boolean get() = !(enforced && attachmentsGb == 0.0)

    /**
     * The name of the plan page and its Settings row (iOS `PlanStatus.title`): Plus is the
     * offer, and an account on Pro sees its own plan.
     */
    fun title(languageTag: String): String =
        if (isProTier) proCard(languageTag, "title") else plansText(languageTag, "name")

    /** One status line for Settings (`statusKey: planStatus`), from plans.json `status`. */
    fun statusLine(languageTag: String): String? = when (val current = plan) {
        AccountPlan.Device -> plansText(languageTag, "status", "device")
        is AccountPlan.Free -> plansText(languageTag, "status", "free")
        is AccountPlan.Plus -> current.paidThroughMs?.let {
            plansText(languageTag, "status", if (current.isPro) "proThrough" else "paidThrough").replace("{date}", day(it))
        } ?: if (current.isPro) plansText(languageTag, "proName") else plansText(languageTag, "status", "plus")
        null -> null
    }

    companion object {
        const val PLAN_STATUS_KEY = "planStatus"
        const val PAGE = "plus"

        private val PAID_SOURCES = setOf("apple", "google", "stripe")

        fun accountPlan(answer: AccountEntitlement): AccountPlan {
            val live = answer.rows.filter { it.active }
            if (!answer.active || live.isEmpty()) {
                // A row from the old reverse trial (ADR 0091 §4 removed it) is not a lapsed plan.
                return AccountPlan.Free(lapsed = answer.rows.any { it.source != LEGACY_TRIAL })
            }
            val isPro = answer.plan == PRO
            // The words name the plan the account is on, so its rows give the date. A legacy
            // reverse-trial row still active reads like a grant.
            val paid = live.filter { !isPro || it.plan == PRO }
            if (paid.isEmpty()) return AccountPlan.Free(lapsed = false)
            paid.firstOrNull { it.expiresAtMs == null }?.let { return AccountPlan.Plus(null, it.source, isPro) }
            val latest = paid.maxBy { it.expiresAtMs ?: 0L }
            return AccountPlan.Plus(latest.expiresAtMs, latest.source, isPro)
        }

        private const val LEGACY_TRIAL = "trial"
        private const val PRO = "pro"

        private fun day(ms: Long): String = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(ms))
    }
}

/** The sync status word for `statusKey: syncStatus` (iOS `liveSyncSummary`). */
internal fun syncStatusLine(signedIn: Boolean, state: SyncState, languageTag: String): String {
    if (!signedIn) return plansText(languageTag, "status", "device")
    // The server does not sync this device: match Settings -> Account status badge ("Not syncing").
    if (state == SyncState.NotSyncing) return settingsCopy(SYNC_ACCOUNT_STATUS_KEY, "notSyncing", languageTag)
    val id = when (state) {
        SyncState.Syncing -> "syncing"
        is SyncState.Failed -> "offline"
        SyncState.NeedsSignIn -> "needsSignIn"
        SyncState.Idle, is SyncState.Synced -> "synced"
        SyncState.NotSyncing -> "offline"
    }
    return settingsCopy(SYNC_STATUS_KEY, id, languageTag)
}

internal const val SYNC_STATUS_KEY = "syncStatus"
private const val SYNC_ACCOUNT_STATUS_KEY = "sync_account_status"

/**
 * Surface `account_profile_card`: the root row that opens Account. The name the user
 * gave and the plan badge; sync state appears only when offline or not syncing.
 * Signed out, "On this device · Sign in to sync".
 */
@Composable
internal fun AccountProfileCard(
    name: String,
    signedIn: Boolean,
    plans: PlanSettingsModel,
    syncState: SyncState,
    languageTag: String,
    onClick: () -> Unit,
    avatar: (@Composable () -> Unit)? = null,
) {
    val title = name.trim().ifEmpty { settingsCopy(ACCOUNT_CARD, "yourProfile", languageTag) }
    val detail = if (signedIn) {
        val plan = when {
            plans.isProTier -> plansText(languageTag, "proName")
            plans.isPlus -> plansText(languageTag, "shortName")
            else -> plansText(languageTag, "status", "free")
        }
        val alert = when {
            plans.deviceNotSyncing || syncState == SyncState.NotSyncing ->
                settingsCopy(SYNC_ACCOUNT_STATUS_KEY, "notSyncing", languageTag)
            syncState is SyncState.Failed || syncState == SyncState.NeedsSignIn ->
                syncStatusLine(signedIn = true, state = syncState, languageTag = languageTag)
            else -> null
        }
        if (alert != null) "$plan · $alert" else plan
    } else {
        settingsCopy(ACCOUNT_CARD, "signInToSync", languageTag)
    }
    ListItem(
        leadingContent = avatar,
        headlineContent = { Text(title, style = MaterialTheme.typography.titleMedium) },
        supportingContent = { Text(detail) },
        trailingContent = { Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant) },
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
    )
}

private const val ACCOUNT_CARD = "account_profile_card"

/**
 * Surface `plus_offer` (Settings ▸ Account ▸ Septena Plus): the account's plan and
 * what it includes, then each plan above it, in the premium language
 * (docs/PREMIUM_LANGUAGE.md), like iOS `SeptenaPlusPane`. It sells nothing: the
 * Google Play purchase is #176. The full comparison is on the website.
 */
@Composable
internal fun PlusOffer(
    plans: PlanSettingsModel,
    languageTag: String,
    syncState: SyncState? = null,
    upsellId: String? = null,
) {
    val document = RegistryCatalog.document("plans")
    val current: PlanTier? = when {
        plans.isProTier -> PlanTier.PRO
        plans.isPlus -> PlanTier.PLUS
        else -> null
    }
    // Why first (docs/PREMIUM_LANGUAGE.md, spec §7.1): the moment that opened the sheet
    // comes before any plan, as on Apple `PlanPitch.reason` and the web sheet.
    val moment = upsellId?.let { planUpsell(it, languageTag) }
    moment?.let { (title, detail) ->
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            Text(
                detail,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth()) {
        PlanWashBackdrop(
            isPro = current == PlanTier.PRO,
            modifier = Modifier.matchParentSize(),
            fadeHeight = 160.dp,
        )
        Column(modifier = Modifier.fillMaxWidth()) {
            if (current != null) {
                val status = plans.statusLine(languageTag)
                val name = if (current == PlanTier.PRO) plansText(languageTag, "proName") else plansText(languageTag, "shortName")
                PlanHead(current, if (status == null || status == name) planCardField(current.id, "detail", languageTag) else status, languageTag)
            } else if (moment == null) {
                Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                    Text(plansText(languageTag, "headline"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(
                        plansText(languageTag, "subhead"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }
        }
    }
    if (current == null) {
        plans.statusLine(languageTag)?.let { line ->
            ListItem(
                headlineContent = { Text(plansText(languageTag, "labels", "yourPlan")) },
                trailingContent = { Text(line, color = MaterialTheme.colorScheme.onSurfaceVariant) },
            )
        }
    }
    // The second-device moment (iOS `SeptenaPlusPane`): the server answered HTTP 402 to sync.
    val scope = rememberCoroutineScope()
    if (syncState == SyncState.NotSyncing || plans.deviceNotSyncing) {
        planUpsell(SECOND_DEVICE_UPSELL_ID, languageTag)?.let { (title, detail) ->
            // The moment above already said it: only the free way out stays here.
            val said = upsellId == SECOND_DEVICE_UPSELL_ID
            ListItem(
                headlineContent = { if (!said) Text(title) },
                supportingContent = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!said) Text(detail)
                        OutlinedButton(
                            enabled = !plans.claimingDevice,
                            onClick = { scope.launch { plans.claimSyncDevice(languageTag) } },
                        ) {
                            Text(plansText(languageTag, "actions", "syncThisDevice"))
                        }
                        plans.claimError?.let { msg ->
                            Text(
                                msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                },
            )
        }
    }

    // What the account has: its plan's benefits.
    if (current != null) {
        HorizontalDivider()
        SectionHeader(plansText(languageTag, "paywall", "yourPlanIncludes"))
        planBenefits(current, languageTag).forEach { PlanBenefitRow(it) }
    }

    // Each plan above the account's: Plus and Pro, or only Pro on Plus (ADR 0059). The plan
    // that answers the moment comes first (Apple `PlanTier.recommended`).
    val recommended = upsellId?.let(::planUpsellTier)
    val above = when {
        plans.isPro -> emptyList()
        plans.plan is AccountPlan.Plus -> listOf(PlanTier.PRO)
        else -> PlanTier.values().sortedBy { if (it == recommended) 0 else 1 }
    }
    above.forEach { tier ->
        HorizontalDivider()
        Box(modifier = Modifier.fillMaxWidth()) {
            PlanWashBackdrop(
                isPro = tier == PlanTier.PRO,
                modifier = Modifier.matchParentSize(),
                fadeHeight = 110.dp,
            )
            PlanHead(tier, planCardField(tier.id, "detail", languageTag), languageTag, markSize = 44.dp)
        }
        planBenefits(tier, languageTag).forEach { PlanBenefitRow(it) }
        PlanBuyButtons(plans, document, tier, languageTag)
        PlanPrices(document, if (tier == PlanTier.PRO) "proPrices" else "prices", languageTag, showPass = tier == PlanTier.PLUS, last = tier == above.last())
    }
    // Every plan screen links the terms and privacy policy, also while checkout is closed (App Review 3.1.2, #1592).
    if (above.isNotEmpty()) {
        val legalHandler = LocalUriHandler.current
        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        ) {
            TextButton(onClick = { legalHandler.openUri(plansText(languageTag, "legal", "terms")) }) {
                Text(signInText(languageTag, "copy", "termsLabel"))
            }
            TextButton(onClick = { legalHandler.openUri(plansText(languageTag, "legal", "privacy")) }) {
                Text(signInText(languageTag, "copy", "privacyLabel"))
            }
        }
    }

    // Manage Subscription and Restore Purchases, as on every other platform (Apple `PlusOwnedView`).
    PlayStoreActions(plans, languageTag)

    if (plans.plan == AccountPlan.Device) {
        HorizontalDivider()
        ListItem(
            leadingContent = { PlanMark(PlanTier.PLUS, 28.dp) },
            headlineContent = { Text(plansText(languageTag, "noAccount", "action")) },
            supportingContent = { Text(plansText(languageTag, "accountNote")) },
        )
    }

    // The full table lives on the website, where it has room.
    HorizontalDivider()
    val uriHandler = LocalUriHandler.current
    val compareURL = document.fields["compareURL"].stringValue()
    ListItem(
        headlineContent = { Text(plansText(languageTag, "paywall", "compareAll"), color = LocalMagicPlusColors.current.fill) },
        modifier = Modifier.fillMaxWidth().clickable(enabled = compareURL != null) { compareURL?.let(uriHandler::openUri) },
    )
    // Nothing to cancel while checkout is closed (#1592).
    val checkoutOpen = (document.fields["checkout"] as? JsonValue.ObjectValue)?.fields?.get("open").booleanValue() == true
    document.objects("promises").filter { checkoutOpen || it.fields["id"].stringValue() != "cancel" }.forEach { promise ->
        SectionFooter("✓  " + registryText(promise.fields["title"].stringValue(), languageTag))
    }
}

/**
 * Manage Subscription opens the Play subscription center for the account's active Play subscription.
 * Restore Purchases runs in a copy that Google Play installed, for a signed-in account.
 */
@Composable
private fun PlayStoreActions(plans: PlanSettingsModel, languageTag: String) {
    val context = LocalContext.current
    val signedIn = plans.plan != null && plans.plan != AccountPlan.Device
    if (!signedIn) return
    val uriHandler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val managed = plans.playSubscriptionProduct(languageTag)
    val canRestore = PlayBilling.available(context)
    if (managed == null && !canRestore) return
    HorizontalDivider()
    managed?.let { productId ->
        ListItem(
            headlineContent = { Text(plansText(languageTag, "actions", "manage"), color = LocalMagicPlusColors.current.fill) },
            modifier = Modifier.fillMaxWidth().clickable { uriHandler.openUri(PlayBilling.manageUrl(context, productId)) },
        )
    }
    if (canRestore) {
        ListItem(
            headlineContent = {
                Text(
                    plansText(languageTag, "actions", "restore"),
                    color = if (plans.restoring) MaterialTheme.colorScheme.onSurfaceVariant else LocalMagicPlusColors.current.fill,
                )
            },
            modifier = Modifier.fillMaxWidth().clickable(enabled = !plans.restoring) { scope.launch { plans.restore(context) } },
        )
    }
}

/** The account can buy in this copy: checkout is open, it is signed in, and Play Billing or web checkout can run. */
@Composable
private fun canBuyHere(plans: PlanSettingsModel): Boolean {
    val context = LocalContext.current
    val checkoutOpen = (RegistryCatalog.document("plans").fields["checkout"] as? JsonValue.ObjectValue)?.fields?.get("open").booleanValue() == true
    val signedIn = plans.plan != null && plans.plan != AccountPlan.Device
    // A copy from Google Play sells only through Play; without the Play key it shows the notice.
    return checkoutOpen && signedIn && (PlayBilling.available(context) || !PlayBilling.installedFromPlay(context))
}

/** One button per price of [tier], and the one-time pass under Plus (ADR 0088). */
@Composable
private fun PlanBuyButtons(plans: PlanSettingsModel, document: JsonValue.ObjectValue, tier: PlanTier, languageTag: String) {
    if (!canBuyHere(plans)) return
    val activity = LocalContext.current.findActivity() ?: return
    val uriHandler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val prices = document.objects(if (tier == PlanTier.PRO) "proPrices" else "prices")
    val pass = if (tier == PlanTier.PLUS) document.fields["pass"] as? JsonValue.ObjectValue else null
    // The store's free week on the yearly prices (ADR 0091 §4): only what Google Play lists
    // for this person, so a person who is not eligible sees the normal price and button.
    val introOffer = document.fields["introOffer"] as? JsonValue.ObjectValue
    val introPriceIds = (introOffer?.fields?.get("prices") as? JsonValue.ArrayValue)?.values?.mapNotNull { it.stringValue() }.orEmpty()
    val introProducts = prices.filter { it.fields["id"].stringValue() in introPriceIds }.mapNotNull { it.fields["productId"].stringValue() }
    LaunchedEffect(introProducts, plans.plan) { plans.loadIntroOffers(activity, introProducts) }
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        prices.forEach { price ->
            val id = price.fields["id"].stringValue() ?: return@forEach
            val productId = price.fields["productId"].stringValue() ?: return@forEach
            val offer = plans.introOffers[productId].takeIf { id in introPriceIds }
            val label = if (offer != null) plansText(languageTag, "introOffer", "action")
                else registryText(price.fields["label"].stringValue(), languageTag)
            val onClick = { scope.launch { plans.buy(activity, id, productId, isPass = false, languageTag, uriHandler::openUri) } }
            if (price.fields["highlighted"].booleanValue() == true) {
                PlanFilledButton(onClick = { onClick() }, enabled = plans.buying == null, modifier = Modifier.fillMaxWidth()) { Text(label) }
            } else {
                PlanOutlinedButton(onClick = { onClick() }, enabled = plans.buying == null, modifier = Modifier.fillMaxWidth()) { Text(label) }
            }
            if (offer != null) IntroOfferTimeline(offer, languageTag)
        }
        pass?.let { p ->
            val id = p.fields["id"].stringValue()
            val productId = p.fields["productId"].stringValue()
            if (id != null && productId != null) {
                PlanOutlinedButton(
                    enabled = plans.buying == null,
                    onClick = { scope.launch { plans.buy(activity, id, productId, isPass = true, languageTag, uriHandler::openUri) } },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(registryText(p.fields["action"].stringValue(), languageTag))
                }
            }
        }
        plans.buyNote?.let { note ->
            Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/**
 * The free week on a yearly price (ADR 0091 §4, plans.json `introOffer`): its label, then today,
 * the first charge day with the store's price, and the day to cancel by. The date is today plus
 * the free phase Google Play reports, in the platform's medium date for the app language.
 */
@Composable
private fun IntroOfferTimeline(offer: PlayBilling.IntroOffer, languageTag: String) {
    val chargeDay = remember(offer.freePeriod, languageTag) {
        runCatching {
            LocalDate.now().plus(java.time.Period.parse(offer.freePeriod))
                .format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.forLanguageTag(languageTag)))
        }.getOrNull()
    }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            plansText(languageTag, "introOffer", "label"),
            style = MaterialTheme.typography.labelLarge,
            color = LocalMagicPlusColors.current.fill,
        )
        Text(plansText(languageTag, "introOffer", "today"), style = MaterialTheme.typography.bodySmall)
        if (chargeDay != null) {
            Text(
                plansText(languageTag, "introOffer", "charge").replace("{date}", chargeDay).replace("{price}", offer.priceAfter),
                style = MaterialTheme.typography.bodySmall,
            )
            Text(
                plansText(languageTag, "introOffer", "cancelBy").replace("{date}", chargeDay),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** What one plan costs (`prices` for Plus, `proPrices` for Pro): the highlighted price strong, the other after it, and the one-time pass for Plus (ADR 0088). */
@Composable
private fun PlanPrices(document: JsonValue.ObjectValue, key: String, languageTag: String, showPass: Boolean = false, last: Boolean) {
    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        document.objects(key).forEach { price ->
            val highlighted = price.fields["highlighted"].booleanValue() == true
            Text(
                registryText(price.fields["label"].stringValue(), languageTag),
                fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Normal,
                style = if (highlighted) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium,
                color = if (highlighted) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (highlighted) {
                Text(
                    registryText(price.fields["detail"].stringValue(), languageTag),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (showPass) {
            (document.fields["pass"] as? JsonValue.ObjectValue)?.let { pass ->
                Text(
                    registryText(pass.fields["label"].stringValue(), languageTag),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 4.dp),
                )
                Text(
                    registryText(pass.fields["rateDetail"].stringValue(), languageTag),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    // One checkout line under the last plan, not one per plan.
    if (!last) return
    val checkoutOpen = (document.fields["checkout"] as? JsonValue.ObjectValue)?.fields?.get("open").booleanValue() == true
    SectionFooter(if (checkoutOpen) plansText(languageTag, "priceFootnote") else plansText(languageTag, "checkout", "notice"))
}

/** Title and detail of a plans.json `upsells` note, localized; null when the id is unknown. */
internal fun planUpsell(id: String, languageTag: String): Pair<String, String>? =
    RegistryCatalog.document("plans").objects("upsells").firstOrNull { it.fields["id"].stringValue() == id }
        ?.let { registryText(it.fields["title"].stringValue(), languageTag) to registryText(it.fields["detail"].stringValue(), languageTag) }

/** True when plans.json `upsells` has a moment with this id. */
internal fun hasPlanUpsell(id: String): Boolean =
    RegistryCatalog.document("plans").objects("upsells").any { it.fields["id"].stringValue() == id }

/** The plan that answers an upsell moment (plans.json `upsells[].plan`); Plus when the moment names none. */
internal fun planUpsellTier(id: String): PlanTier {
    val plan = RegistryCatalog.document("plans").objects("upsells")
        .firstOrNull { it.fields["id"].stringValue() == id }?.fields?.get("plan").stringValue()
    return if (plan == PlanTier.PRO.id) PlanTier.PRO else PlanTier.PLUS
}

/** "See Plus" or "See Pro": the button of an upsell moment, for the plan that answers it. */
internal fun planUpsellAction(id: String, languageTag: String): String =
    plansText(languageTag, "paywall", if (planUpsellTier(id) == PlanTier.PRO) "seePro" else "seePlus")

/**
 * A plan's call to action (docs/PREMIUM_LANGUAGE.md "Color"): brand fill with brand ink
 * text, never the platform accent. Persimmon under Colorful, the chosen fruit otherwise.
 */
@Composable
internal fun PlanFilledButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
    val brand = LocalMagicPlusColors.current
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        colors = ButtonDefaults.buttonColors(containerColor = brand.fill, contentColor = brand.ink),
        content = content,
    )
}

/** A plan's second action: an outlined button with brand text. */
@Composable
internal fun PlanOutlinedButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = LocalMagicPlusColors.current.fill),
        content = content,
    )
}

/** A plan's quiet action ("See Plus", "See Pro"): a text button in the brand color. */
@Composable
internal fun PlanTextButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    contentPadding: androidx.compose.foundation.layout.PaddingValues = ButtonDefaults.TextButtonContentPadding,
    content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        contentPadding = contentPadding,
        colors = ButtonDefaults.textButtonColors(contentColor = LocalMagicPlusColors.current.fill),
        content = content,
    )
}

/** A field of a plan card (plans.json `cards`). Pro has one; the paywalls offer it in #719 (ADR 0059). */
internal fun planCardField(id: String, field: String, languageTag: String): String =
    RegistryCatalog.document("plans").objects("cards").firstOrNull { it.fields["id"].stringValue() == id }
        ?.let { registryText(it.fields[field].stringValue(), languageTag) }.orEmpty()

private fun proCard(languageTag: String, field: String): String = planCardField("pro", field, languageTag)

private fun JsonValue.ObjectValue.objects(key: String): List<JsonValue.ObjectValue> =
    (fields[key] as? JsonValue.ArrayValue)?.values.orEmpty().filterIsInstance<JsonValue.ObjectValue>()

@Composable
internal fun SectionHeader(text: String) {
    if (text.isEmpty()) return
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        modifier = Modifier.padding(start = 16.dp, top = 14.dp, bottom = 2.dp),
    )
}

@Composable
internal fun SectionFooter(text: String) {
    if (text.isEmpty()) return
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
    )
}

/** Shared sheet presenting [PlusOffer] with an optional live [syncState] for blocked devices. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlusOfferSheet(
    graph: AndroidAppGraph,
    languageTag: String,
    /** The upsell moment that opened the sheet (plans.json `upsells[].id`); it shows first. */
    upsellId: String?,
    syncState: SyncState? = null,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val plans = remember(graph) { PlanSettingsModel(graph) }
    LaunchedEffect(graph, signedIn) { plans.refresh(signedIn = signedIn) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(bottom = 24.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spacer(modifier = Modifier.weight(1f))
                TextButton(onClick = onDismiss) {
                    Text(plansText(languageTag, "paywall", "done"))
                }
            }
            PlusOffer(plans = plans, languageTag = languageTag, syncState = syncState, upsellId = upsellId)
        }
    }
}

internal suspend fun upsellsSeen(graph: AndroidAppGraph): Set<String> =
    (graph.syncedSettings.value(RegistrySettingKeys.UPSELLS_SEEN) as? JsonValue.ArrayValue)
        ?.values
        ?.mapNotNull { it.stringValue() }
        ?.toSet()
        .orEmpty()

internal suspend fun markUpsellSeen(graph: AndroidAppGraph, id: String) {
    val current = upsellsSeen(graph)
    if (id in current) return
    val updated = (current + id).sorted().map { JsonValue.StringValue(it) }
    graph.syncedSettingsMutator.set(RegistrySettingKeys.UPSELLS_SEEN, JsonValue.ArrayValue(updated))
    graph.sync.noteLocalChange()
    graph.sync.requestSync()
}

/**
 * Quiet plan banner on Today (iOS `TaskNotices` & Web `SeptenaApp`): shows `second_device` when
 * this install lost its Free sync slot.
 */
@Composable
internal fun TodayPlanNoticeCard(
    graph: AndroidAppGraph,
    languageTag: String,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    modifier: Modifier = Modifier,
) {
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val syncState by graph.sync.state.collectAsStateWithLifecycle()
    val plans = remember(graph) { PlanSettingsModel(graph) }
    /** The moment whose "See Plus" opened the plan sheet; null while it is closed. */
    var showingPlus by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(graph, signedIn, syncState == SyncState.NotSyncing) {
        plans.refresh(signedIn)
    }
    val blocked = signedIn && (plans.deviceNotSyncing || syncState == SyncState.NotSyncing)
    val momentId = if (blocked) SECOND_DEVICE_UPSELL_ID else null
    if (momentId != null) {
        val tier = planUpsellTier(momentId)
        planUpsell(momentId, languageTag)?.let { (title, detail) ->
            TaskCardSlice(
                position = TaskCardPosition.Solo,
                isSelected = false,
                isDark = isDark,
                hasActiveTexture = hasActiveTexture,
                modifier = modifier,
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.Top,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
                ) {
                    PlanMark(tier, 28.dp)
                    Column(
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = title,
                                fontSize = 14.5.sp,
                                lineHeight = 20.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                            Text(
                                text = detail,
                                fontSize = 13.5.sp,
                                lineHeight = 18.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        plans.claimError?.let { msg ->
                            Text(
                                text = msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedButton(
                                enabled = !plans.claimingDevice,
                                onClick = { scope.launch { plans.claimSyncDevice(languageTag) } },
                                modifier = Modifier.heightIn(min = 42.dp),
                            ) {
                                Text(plansText(languageTag, "actions", "syncThisDevice"))
                            }
                            PlanTextButton(
                                onClick = { showingPlus = momentId },
                                modifier = Modifier.heightIn(min = 42.dp),
                            ) {
                                Text(planUpsellAction(momentId, languageTag))
                            }

                        }
                    }
                }
            }
        }
    }

    showingPlus?.let { moment ->
        PlusOfferSheet(
            graph = graph,
            languageTag = languageTag,
            upsellId = moment,
            syncState = syncState,
            onDismiss = { showingPlus = null },
        )
    }
}

internal const val SECOND_DEVICE_UPSELL_ID = "second_device"

/**
 * The memory edge on the Logbook (ADR 0075, Apple `TaskNotices.historyEdge`, web
 * `PlanUpsellBanner`): the plan's window hides older finished work. The detail shows
 * until the account has seen the moment; then the title and the button stay (spec §7.1).
 * The caller draws it only while [TaskHomeUiState.logbookHiddenOlder] is above zero.
 */
@Composable
internal fun LogbookMemoryEdgeCard(
    graph: AndroidAppGraph,
    languageTag: String,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    modifier: Modifier = Modifier,
) {
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    var seen by remember { mutableStateOf(true) }
    var showingPlus by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(graph, signedIn, dataVersion) {
        seen = signedIn && HISTORY_EDGE_UPSELL_ID in withContext(Dispatchers.IO) { upsellsSeen(graph) }
    }
    val (title, detail) = planUpsell(HISTORY_EDGE_UPSELL_ID, languageTag) ?: return
    TaskCardSlice(
        position = TaskCardPosition.Solo,
        isSelected = false,
        isDark = isDark,
        hasActiveTexture = hasActiveTexture,
        modifier = modifier,
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
        ) {
            PlanMark(planUpsellTier(HISTORY_EDGE_UPSELL_ID), 28.dp)
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text(
                    text = title,
                    fontSize = 14.5.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (!seen) {
                    Text(
                        text = detail,
                        fontSize = 13.5.sp,
                        lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                PlanTextButton(
                    onClick = {
                        // Opening the sheet from the moment counts as seeing it (spec §7.1).
                        seen = true
                        showingPlus = true
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { markUpsellSeen(graph, HISTORY_EDGE_UPSELL_ID) } }
                        }
                    },
                    modifier = Modifier.heightIn(min = 42.dp),
                ) {
                    Text(planUpsellAction(HISTORY_EDGE_UPSELL_ID, languageTag))
                }
            }
        }
    }
    if (showingPlus) {
        PlusOfferSheet(
            graph = graph,
            languageTag = languageTag,
            upsellId = HISTORY_EDGE_UPSELL_ID,
            onDismiss = { showingPlus = false },
        )
    }
}
