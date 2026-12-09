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
import java.util.Date

/** The account's plan, as the server reports it (ADR 0010, ADR 0023). Same cases as iOS `PlanStatus.Plan`. */
internal sealed interface AccountPlan {
    /** No account on this device: the full app, local only. */
    data object Device : AccountPlan

    /** Signed in, no active entitlement. */
    data class Free(val lapsed: Boolean) : AccountPlan

    /** The reverse trial: Plus limits, nothing paid. */
    data class Trial(val endsAtMs: Long) : AccountPlan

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
    var trialEnded by mutableStateOf(false)
        private set
    var attachmentsGb by mutableStateOf<Double?>(null)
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

    suspend fun refresh(signedIn: Boolean) {
        if (!signedIn) {
            plan = AccountPlan.Device
            deviceLimit = null
            deviceNotSyncing = false
            enforced = false
            trialEnded = false
            attachmentsGb = null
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
            trialEnded = computeTrialEnded(answer)
            attachmentsGb = answer.attachmentsGb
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
                when (PlayBilling.purchase(activity, userId, productId, replacing)) {
                    PlayBilling.Outcome.BOUGHT -> {
                        runCatching { withContext(Dispatchers.IO) { graph.access.syncPurchases() } }
                        refresh(signedIn = true)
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

    val isPlus: Boolean get() = plan is AccountPlan.Plus || plan is AccountPlan.Trial

    /** The account's plan includes file sync (`PlanStatus.fileSyncInPlan` on Apple); null while loading. */
    val fileSyncInPlan: Boolean?
        get() = if (plan == null) null else if (isPlus) true else attachmentsGb?.let { it > 0.0 } ?: false

    val showsFileSyncUpsell: Boolean get() = fileSyncInPlan == false

    val attachmentsAllowed: Boolean get() = !(enforced && attachmentsGb == 0.0)

    /**
     * The name of the plan page and its Settings row (iOS `PlanStatus.title`): Plus is the
     * offer, and an account on Pro sees its own plan.
     */
    fun title(languageTag: String): String =
        if (isPro) proCard(languageTag, "title") else plansText(languageTag, "name")

    /** One status line for Settings (`statusKey: planStatus`), from plans.json `status`. */
    fun statusLine(languageTag: String): String? = when (val current = plan) {
        AccountPlan.Device -> plansText(languageTag, "status", "device")
        is AccountPlan.Free -> plansText(languageTag, "status", "free")
        is AccountPlan.Trial -> plansText(languageTag, "status", "trialEnds").replace("{date}", day(current.endsAtMs))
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
                return AccountPlan.Free(lapsed = answer.rows.any { it.source != TRIAL })
            }
            val isPro = answer.plan == PRO
            // The words name the plan the account is on, so its rows give the date.
            val paid = live.filter { if (isPro) it.plan == PRO else it.source != TRIAL }
            if (paid.isEmpty()) {
                val end = answer.trialEndsAtMs ?: live.mapNotNull { it.expiresAtMs }.maxOrNull() ?: 0L
                return AccountPlan.Trial(end)
            }
            paid.firstOrNull { it.expiresAtMs == null }?.let { return AccountPlan.Plus(null, it.source, isPro) }
            val latest = paid.maxBy { it.expiresAtMs ?: 0L }
            return AccountPlan.Plus(latest.expiresAtMs, latest.source, isPro)
        }

        fun computeTrialEnded(answer: AccountEntitlement, nowMs: Long = System.currentTimeMillis()): Boolean {
            if (answer.active) return false
            val hadExpiredTrial = answer.rows.any { row ->
                val expiresAt = row.expiresAtMs
                row.source == TRIAL && !row.active && (expiresAt == null || expiresAt <= nowMs)
            }
            val hadNonTrial = answer.rows.any { it.source != TRIAL }
            return hadExpiredTrial && !hadNonTrial
        }

        private const val TRIAL = "trial"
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
            plans.isPro -> plansText(languageTag, "proName")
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
internal fun PlusOffer(plans: PlanSettingsModel, languageTag: String, syncState: SyncState? = null) {
    val document = RegistryCatalog.document("plans")
    val current: PlanTier? = when {
        plans.isPro -> PlanTier.PRO
        plans.isPlus -> PlanTier.PLUS
        else -> null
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
            } else {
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
        planUpsell("second_device", languageTag)?.let { (title, detail) ->
            ListItem(
                headlineContent = { Text(title) },
                supportingContent = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(detail)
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

    // Each plan above the account's: Plus and Pro, or only Pro on Plus (ADR 0059).
    val above = when {
        plans.isPro -> emptyList()
        plans.plan is AccountPlan.Plus -> listOf(PlanTier.PRO)
        else -> PlanTier.values().toList()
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
            headlineContent = { Text(plansText(languageTag, "trial", "title")) },
            supportingContent = { Text(plansText(languageTag, "trial", "detail")) },
        )
    }

    // The full table lives on the website, where it has room.
    HorizontalDivider()
    val uriHandler = LocalUriHandler.current
    val compareURL = document.fields["compareURL"].stringValue()
    ListItem(
        headlineContent = { Text(plansText(languageTag, "paywall", "compareAll"), color = MaterialTheme.colorScheme.primary) },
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
            headlineContent = { Text(plansText(languageTag, "actions", "manage"), color = MaterialTheme.colorScheme.primary) },
            modifier = Modifier.fillMaxWidth().clickable { uriHandler.openUri(PlayBilling.manageUrl(context, productId)) },
        )
    }
    if (canRestore) {
        ListItem(
            headlineContent = {
                Text(
                    plansText(languageTag, "actions", "restore"),
                    color = if (plans.restoring) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.primary,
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
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        prices.forEach { price ->
            val id = price.fields["id"].stringValue() ?: return@forEach
            val productId = price.fields["productId"].stringValue() ?: return@forEach
            val label = registryText(price.fields["label"].stringValue(), languageTag)
            val onClick = { scope.launch { plans.buy(activity, id, productId, isPass = false, languageTag, uriHandler::openUri) } }
            if (price.fields["highlighted"].booleanValue() == true) {
                Button(enabled = plans.buying == null, onClick = { onClick() }, modifier = Modifier.fillMaxWidth()) { Text(label) }
            } else {
                OutlinedButton(enabled = plans.buying == null, onClick = { onClick() }, modifier = Modifier.fillMaxWidth()) { Text(label) }
            }
        }
        pass?.let { p ->
            val id = p.fields["id"].stringValue()
            val productId = p.fields["productId"].stringValue()
            if (id != null && productId != null) {
                OutlinedButton(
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
            PlusOffer(plans = plans, languageTag = languageTag, syncState = syncState)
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
 * Quiet plan banners on Today (iOS `TaskNotices` & Web `SeptenaApp`): shows `second_device` when
 * this install lost its Free sync slot, or the one-time dismissible `trial_end` notice after the
 * 14-day reverse trial ends.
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
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val plans = remember(graph) { PlanSettingsModel(graph) }
    var seen by remember { mutableStateOf<Set<String>>(emptySet()) }
    var loadedSeen by remember { mutableStateOf(false) }
    var showingPlus by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(graph, signedIn, syncState == SyncState.NotSyncing) {
        plans.refresh(signedIn)
    }
    LaunchedEffect(graph, signedIn, dataVersion) {
        if (!signedIn) {
            seen = emptySet()
            loadedSeen = false
            return@LaunchedEffect
        }
        seen = withContext(Dispatchers.IO) { upsellsSeen(graph) }
        loadedSeen = true
    }

    val blocked = signedIn && (plans.deviceNotSyncing || syncState == SyncState.NotSyncing)
    val showTrialEnd = signedIn && !blocked && loadedSeen && plans.trialEnded && TRIAL_END_UPSELL_ID !in seen

    fun dismissTrialEnd() {
        seen = seen + TRIAL_END_UPSELL_ID
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { markUpsellSeen(graph, TRIAL_END_UPSELL_ID) } }
        }
    }

    val momentId = when {
        blocked -> SECOND_DEVICE_UPSELL_ID
        showTrialEnd -> TRIAL_END_UPSELL_ID
        else -> null
    }
    if (momentId != null) {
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
                    PlanMark(PlanTier.PLUS, 28.dp)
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
                        if (blocked) {
                            plans.claimError?.let { msg ->
                                Text(
                                    text = msg,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (blocked) {
                                OutlinedButton(
                                    enabled = !plans.claimingDevice,
                                    onClick = { scope.launch { plans.claimSyncDevice(languageTag) } },
                                    modifier = Modifier.heightIn(min = 42.dp),
                                ) {
                                    Text(plansText(languageTag, "actions", "syncThisDevice"))
                                }
                                TextButton(
                                    onClick = { showingPlus = true },
                                    modifier = Modifier.heightIn(min = 42.dp),
                                ) {
                                    Text(plansText(languageTag, "paywall", "seePlus"))
                                }
                            } else {
                                Button(
                                    onClick = {
                                        dismissTrialEnd()
                                        showingPlus = true
                                    },
                                    modifier = Modifier.heightIn(min = 42.dp),
                                ) {
                                    Text(plansText(languageTag, "paywall", "seePlus"))
                                }
                                TextButton(
                                    onClick = ::dismissTrialEnd,
                                    modifier = Modifier.heightIn(min = 42.dp),
                                ) {
                                    Text(noticeDismissTitle(languageTag))
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showingPlus) {
        PlusOfferSheet(
            graph = graph,
            languageTag = languageTag,
            syncState = syncState,
            onDismiss = { showingPlus = false },
        )
    }
}

private const val SECOND_DEVICE_UPSELL_ID = "second_device"
private const val TRIAL_END_UPSELL_ID = "trial_end"
