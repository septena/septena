package app.septena.desktop

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.booleanValue
import app.septena.core.stringValue
import app.septena.desktop.account.signInText
import app.septena.transport.AccessHttpException
import app.septena.transport.AccountEntitlement
import app.septena.transport.EntitlementRow
import app.septena.transport.SeptenaAccessClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date
import java.util.Locale

internal enum class DesktopPlanTier(val id: String) {
    PLUS("plus"),
    PRO("pro"),
}

internal sealed interface DesktopAccountPlan {
    data object Device : DesktopAccountPlan
    data class Free(val lapsed: Boolean) : DesktopAccountPlan
    data class Trial(val endsAtMs: Long, val isPro: Boolean = true) : DesktopAccountPlan
    data class Plus(val paidThroughMs: Long?, val source: String, val isPro: Boolean = false) : DesktopAccountPlan
}

internal enum class DesktopCheckoutOutcome {
    OPENED,
    OWNED_ELSEWHERE,
    FAILED,
}

internal data class DesktopPlanPrice(
    val id: String,
    val productId: String,
    val highlighted: Boolean,
    val label: String,
    val detail: String,
)

internal data class DesktopPlanPass(
    val id: String,
    val productId: String,
    val title: String,
    val detail: String,
    val label: String,
    val rateDetail: String,
    val action: String,
)

internal data class DesktopPlanBenefit(
    val id: String,
    val icon: String,
    val title: String,
    val detail: String,
)

internal data class DesktopPlanCard(
    val id: String,
    val title: String,
    val detail: String,
    val footnote: String?,
)

internal data class DesktopPlanPromise(
    val id: String,
    val title: String,
    val detail: String,
)

internal data class DesktopPlanUpsell(
    val id: String,
    val plan: String,
    val title: String,
    val detail: String,
)

internal data class DesktopPlanLegalLinks(
    val termsUrl: String,
    val privacyUrl: String,
    val termsLabel: String,
    val privacyLabel: String,
)

/** Reads canonical plan tiers, prices, Pay once pass, upsell copy, and legal links from `registry/plans.json`. */
internal object DesktopPlanRegistry {
    private fun plansDoc(): JsonValue.ObjectValue = RegistryCatalog.document("plans")

    private fun loc(raw: String?, languageTag: String): String {
        val text = raw ?: return ""
        return RegistryCatalog.localizedString(text, languageTag) ?: text
    }

    private fun JsonValue.ObjectValue.objects(key: String): List<JsonValue.ObjectValue> =
        (fields[key] as? JsonValue.ArrayValue)?.values.orEmpty().filterIsInstance<JsonValue.ObjectValue>()

    fun checkoutOpen(): Boolean =
        (plansDoc().fields["checkout"] as? JsonValue.ObjectValue)?.fields?.get("open").booleanValue() == true

    fun checkoutNotice(languageTag: String): String = plansText(languageTag, "checkout", "notice")

    fun priceFootnote(languageTag: String): String = plansText(languageTag, "priceFootnote")

    fun compareUrl(): String = plansDoc().fields["compareURL"].stringValue().orEmpty()

    fun tierName(tier: DesktopPlanTier, languageTag: String): String =
        plansText(languageTag, if (tier == DesktopPlanTier.PRO) "proName" else "shortName")

    fun card(id: String, languageTag: String): DesktopPlanCard? =
        plansDoc().objects("cards").firstOrNull { it.fields["id"].stringValue() == id }?.let { obj ->
            DesktopPlanCard(
                id = id,
                title = loc(obj.fields["title"].stringValue(), languageTag),
                detail = loc(obj.fields["detail"].stringValue(), languageTag),
                footnote = obj.fields["footnote"].stringValue()?.let { loc(it, languageTag) },
            )
        }

    fun prices(tier: DesktopPlanTier, languageTag: String): List<DesktopPlanPrice> {
        val key = if (tier == DesktopPlanTier.PRO) "proPrices" else "prices"
        return plansDoc().objects(key).mapNotNull { obj ->
            val id = obj.fields["id"].stringValue() ?: return@mapNotNull null
            val productId = obj.fields["productId"].stringValue() ?: return@mapNotNull null
            DesktopPlanPrice(
                id = id,
                productId = productId,
                highlighted = obj.fields["highlighted"].booleanValue() == true,
                label = loc(obj.fields["label"].stringValue(), languageTag),
                detail = loc(obj.fields["detail"].stringValue(), languageTag),
            )
        }
    }

    fun payOncePass(languageTag: String): DesktopPlanPass? {
        val pass = plansDoc().fields["pass"] as? JsonValue.ObjectValue ?: return null
        val id = pass.fields["id"].stringValue() ?: return null
        val productId = pass.fields["productId"].stringValue() ?: return null
        return DesktopPlanPass(
            id = id,
            productId = productId,
            title = loc(pass.fields["title"].stringValue(), languageTag),
            detail = loc(pass.fields["detail"].stringValue(), languageTag),
            label = loc(pass.fields["label"].stringValue(), languageTag),
            rateDetail = loc(pass.fields["rateDetail"].stringValue(), languageTag),
            action = loc(pass.fields["action"].stringValue(), languageTag),
        )
    }

    fun benefits(tier: DesktopPlanTier, languageTag: String): List<DesktopPlanBenefit> {
        val benefitsObj = plansDoc().fields["benefits"] as? JsonValue.ObjectValue ?: return emptyList()
        return benefitsObj.objects(tier.id).mapNotNull { obj ->
            val id = obj.fields["id"].stringValue() ?: return@mapNotNull null
            DesktopPlanBenefit(
                id = id,
                icon = obj.fields["icon"].stringValue().orEmpty(),
                title = loc(obj.fields["title"].stringValue(), languageTag),
                detail = loc(obj.fields["detail"].stringValue(), languageTag),
            )
        }
    }

    /** The plan promises. "Cancel at any time" waits for checkout: before it opens there is nothing to cancel (#1592). */
    fun promises(languageTag: String): List<DesktopPlanPromise> =
        plansDoc().objects("promises").mapNotNull { obj ->
            val id = obj.fields["id"].stringValue() ?: return@mapNotNull null
            if (id == "cancel" && !checkoutOpen()) return@mapNotNull null
            DesktopPlanPromise(
                id = id,
                title = loc(obj.fields["title"].stringValue(), languageTag),
                detail = loc(obj.fields["detail"].stringValue(), languageTag),
            )
        }

    fun upsell(id: String, languageTag: String): DesktopPlanUpsell? =
        plansDoc().objects("upsells").firstOrNull { it.fields["id"].stringValue() == id }?.let { obj ->
            DesktopPlanUpsell(
                id = id,
                plan = obj.fields["plan"].stringValue() ?: DesktopPlanTier.PLUS.id,
                title = loc(obj.fields["title"].stringValue(), languageTag),
                detail = loc(obj.fields["detail"].stringValue(), languageTag),
            )
        }

    fun legalLinks(languageTag: String): DesktopPlanLegalLinks = DesktopPlanLegalLinks(
        termsUrl = plansText(languageTag, "legal", "terms"),
        privacyUrl = plansText(languageTag, "legal", "privacy"),
        termsLabel = signInText(languageTag, "copy", "termsLabel"),
        privacyLabel = signInText(languageTag, "copy", "privacyLabel"),
    )

    fun tiersAbove(plan: DesktopAccountPlan?): List<DesktopPlanTier> = when (plan) {
        is DesktopAccountPlan.Plus -> if (plan.isPro) emptyList() else listOf(DesktopPlanTier.PRO)
        else -> listOf(DesktopPlanTier.PLUS, DesktopPlanTier.PRO)
    }

    fun recommendedTier(upsellId: String?, plan: DesktopAccountPlan?): DesktopPlanTier {
        if (plan is DesktopAccountPlan.Plus && !plan.isPro) return DesktopPlanTier.PRO
        val momentPlan = upsellId?.let { id ->
            plansDoc().objects("upsells").firstOrNull { it.fields["id"].stringValue() == id }?.fields?.get("plan")?.stringValue()
        }
        return if (momentPlan == DesktopPlanTier.PRO.id) DesktopPlanTier.PRO else DesktopPlanTier.PLUS
    }
}

/** State holder for Desktop Septena Plus/Pro plans backed by [SeptenaAccessClient]. */
internal class DesktopPlanModel(
    private val client: SeptenaAccessClient?,
) {
    var plan by mutableStateOf<DesktopAccountPlan?>(null)
        private set
    var rows by mutableStateOf<List<EntitlementRow>>(emptyList())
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
    var buyingPriceId by mutableStateOf<String?>(null)
        private set
    var buyNote by mutableStateOf<String?>(null)
        private set
    var managing by mutableStateOf(false)
        private set
    var manageNote by mutableStateOf<String?>(null)
        private set
    var syncingPurchases by mutableStateOf(false)
        private set

    val canCheckout: Boolean get() = client != null

    val isPaidPro: Boolean get() = (plan as? DesktopAccountPlan.Plus)?.isPro == true

    val isPlusOrHigher: Boolean get() = plan is DesktopAccountPlan.Plus || plan is DesktopAccountPlan.Trial

    val currentBenefitTier: DesktopPlanTier?
        get() = when (val current = plan) {
            is DesktopAccountPlan.Plus -> if (current.isPro) DesktopPlanTier.PRO else DesktopPlanTier.PLUS
            is DesktopAccountPlan.Trial -> if (current.isPro) DesktopPlanTier.PRO else DesktopPlanTier.PLUS
            else -> null
        }

    val tiersAbove: List<DesktopPlanTier> get() = DesktopPlanRegistry.tiersAbove(plan)

    val hasWebSubscription: Boolean
        get() = rows.any { it.active && it.source == SOURCE_STRIPE }

    suspend fun refresh(signedIn: Boolean = client != null, syncPurchasesFirst: Boolean = false) {
        val access = client
        if (!signedIn || access == null) {
            plan = DesktopAccountPlan.Device
            rows = emptyList()
            deviceLimit = null
            deviceNotSyncing = false
            enforced = false
            trialEnded = false
            attachmentsGb = null
            return
        }
        if (syncPurchasesFirst) {
            syncingPurchases = true
            try {
                withContext(Dispatchers.IO) { access.syncPurchases() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Webhook sync may still deliver the purchase; keep refreshing entitlement.
            } finally {
                syncingPurchases = false
            }
        }
        try {
            val answer = withContext(Dispatchers.IO) { access.entitlement() }
            applyEntitlement(answer)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Keep the last known plan when offline or temporarily unreachable.
        }
    }

    /** Refreshes purchases then entitlement when the desktop window becomes active after checkout. */
    suspend fun refreshOnWindowActivated() {
        if (client == null) return
        refresh(signedIn = true, syncPurchasesFirst = true)
    }

    fun clearNotes() {
        buyNote = null
        manageNote = null
    }

    /**
     * Starts web checkout (`POST /v1/entitlement/web-checkout {price}`) and opens the returned URL.
     * - HTTP 409 `owned_elsewhere` shows `paywall.upgradeElsewhere`.
     * - `owned_web` calls `manageSubscriptionUrl()` and opens the customer portal in the browser.
     */
    suspend fun checkout(
        priceId: String,
        languageTag: String,
        openUrl: (String) -> Boolean,
    ): DesktopCheckoutOutcome {
        val access = client ?: return DesktopCheckoutOutcome.FAILED
        if (buyingPriceId != null) return DesktopCheckoutOutcome.FAILED
        buyingPriceId = priceId
        buyNote = null
        return try {
            val url = withContext(Dispatchers.IO) { access.webCheckoutUrl(priceId) }
            if (openUrl(url)) {
                DesktopCheckoutOutcome.OPENED
            } else {
                buyNote = plansText(languageTag, "paywall", "failed")
                DesktopCheckoutOutcome.FAILED
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: AccessHttpException) {
            when (failure.errorCode) {
                ERROR_OWNED_ELSEWHERE -> {
                    buyNote = plansText(languageTag, "paywall", "upgradeElsewhere")
                    DesktopCheckoutOutcome.OWNED_ELSEWHERE
                }
                ERROR_OWNED_WEB -> {
                    val portal = try {
                        withContext(Dispatchers.IO) { access.manageSubscriptionUrl() }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        null
                    }
                    if (portal != null && openUrl(portal)) {
                        DesktopCheckoutOutcome.OPENED
                    } else {
                        buyNote = plansText(languageTag, "paywall", "ownedWeb")
                        DesktopCheckoutOutcome.FAILED
                    }
                }
                else -> {
                    buyNote = plansText(languageTag, "paywall", "failed")
                    DesktopCheckoutOutcome.FAILED
                }
            }
        } catch (_: Exception) {
            buyNote = plansText(languageTag, "paywall", "failed")
            DesktopCheckoutOutcome.FAILED
        } finally {
            buyingPriceId = null
        }
    }

    suspend fun manageSubscription(
        languageTag: String,
        openUrl: (String) -> Boolean,
    ): Boolean {
        val access = client ?: return false
        if (managing) return false
        managing = true
        manageNote = null
        return try {
            val portal = withContext(Dispatchers.IO) { access.manageSubscriptionUrl() }
            if (portal != null && openUrl(portal)) {
                true
            } else {
                manageNote = plansText(languageTag, "paywall", "ownedWeb")
                false
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            manageNote = plansText(languageTag, "paywall", "failed")
            false
        } finally {
            managing = false
        }
    }

    fun title(languageTag: String): String =
        if (isPaidPro) DesktopPlanRegistry.card(DesktopPlanTier.PRO.id, languageTag)?.title.orEmpty()
        else plansText(languageTag, "name")

    fun statusLine(languageTag: String): String? = when (val current = plan) {
        DesktopAccountPlan.Device -> plansText(languageTag, "status", "device")
        is DesktopAccountPlan.Free -> plansText(languageTag, "status", "free")
        is DesktopAccountPlan.Trial -> plansText(languageTag, "status", "trialEnds")
            .replace("{date}", formatDate(current.endsAtMs, languageTag))
        is DesktopAccountPlan.Plus -> current.paidThroughMs?.let { ms ->
            plansText(languageTag, "status", if (current.isPro) "proThrough" else "paidThrough")
                .replace("{date}", formatDate(ms, languageTag))
        } ?: if (current.isPro) plansText(languageTag, "proName") else plansText(languageTag, "status", "plus")
        null -> null
    }

    internal fun applyEntitlement(answer: AccountEntitlement) {
        plan = accountPlan(answer)
        rows = answer.rows
        deviceLimit = answer.deviceLimit
        deviceNotSyncing = answer.enforced && answer.deviceSyncing == false && plan is DesktopAccountPlan.Free
        enforced = answer.enforced
        trialEnded = computeTrialEnded(answer)
        attachmentsGb = answer.attachmentsGb
    }

    companion object {
        private const val TRIAL = "trial"
        private const val PRO = "pro"
        private const val SOURCE_STRIPE = "stripe"
        private const val ERROR_OWNED_ELSEWHERE = "owned_elsewhere"
        private const val ERROR_OWNED_WEB = "owned_web"

        fun accountPlan(answer: AccountEntitlement): DesktopAccountPlan {
            val live = answer.rows.filter { it.active }
            if (!answer.active || live.isEmpty()) {
                return DesktopAccountPlan.Free(lapsed = answer.rows.any { it.source != TRIAL })
            }
            val isPro = answer.plan == PRO
            val paid = live.filter { it.source != TRIAL && (!isPro || it.plan == PRO) }
            if (paid.isEmpty()) {
                val end = answer.trialEndsAtMs ?: live.mapNotNull { it.expiresAtMs }.maxOrNull() ?: 0L
                return DesktopAccountPlan.Trial(endsAtMs = end, isPro = isPro)
            }
            paid.firstOrNull { it.expiresAtMs == null }?.let {
                return DesktopAccountPlan.Plus(paidThroughMs = null, source = it.source, isPro = isPro)
            }
            val latest = paid.maxBy { it.expiresAtMs ?: 0L }
            return DesktopAccountPlan.Plus(paidThroughMs = latest.expiresAtMs, source = latest.source, isPro = isPro)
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

        private fun formatDate(ms: Long, languageTag: String): String =
            DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.forLanguageTag(languageTag)).format(Date(ms))
    }
}

/** Plan section rendered inside [DesktopSettingsDialog] (#1320). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopPlanSettingsSection(
    model: DesktopPlanModel,
    languageTag: String,
    syncState: SyncState?,
    onSyncThisDevice: (suspend () -> Unit)?,
    onOpenSheet: (upsellId: String?, initialTier: DesktopPlanTier?) -> Unit,
    onOpenUrl: (String) -> Boolean,
) {
    val scope = rememberCoroutineScope()
    val currentTier = model.currentBenefitTier
    val statusText = model.statusLine(languageTag)
    val tiersAbove = model.tiersAbove
    val checkoutOpen = DesktopPlanRegistry.checkoutOpen()
    val legal = remember(languageTag) { DesktopPlanRegistry.legalLinks(languageTag) }
    val compareUrl = remember { DesktopPlanRegistry.compareUrl() }

    LaunchedEffect(model) {
        model.refresh()
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Surface(
            shape = RoundedCornerShape(10.dp),
            tonalElevation = 1.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (currentTier != null) {
                    val card = DesktopPlanRegistry.card(currentTier.id, languageTag)
                    Text(
                        text = card?.title ?: DesktopPlanRegistry.tierName(currentTier, languageTag),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = statusText ?: card?.detail.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text(
                        text = plansText(languageTag, "headline"),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = plansText(languageTag, "subhead"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (!statusText.isNullOrBlank()) {
                        Text(
                            text = "${plansText(languageTag, "labels", "yourPlan")}: $statusText",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                }
            }
        }

        if ((syncState == SyncState.NotSyncing || model.deviceNotSyncing) && onSyncThisDevice != null) {
            val secondDevice = DesktopPlanRegistry.upsell("second_device", languageTag)
            if (secondDevice != null) {
                var claiming by remember { mutableStateOf(false) }
                var claimError by remember { mutableStateOf<String?>(null) }
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(secondDevice.title, style = MaterialTheme.typography.labelLarge)
                        Text(
                            secondDevice.detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                enabled = !claiming,
                                onClick = {
                                    scope.launch {
                                        claiming = true
                                        claimError = null
                                        try {
                                            onSyncThisDevice()
                                            model.refresh()
                                        } catch (cancelled: CancellationException) {
                                            throw cancelled
                                        } catch (failure: Exception) {
                                            claimError = syncThisDeviceFailure(failure, languageTag)
                                        } finally {
                                            claiming = false
                                        }
                                    }
                                },
                            ) {
                                Text(plansText(languageTag, "actions", "syncThisDevice"))
                            }
                            TextButton(onClick = { onOpenSheet("second_device", DesktopPlanTier.PLUS) }) {
                                Text(plansText(languageTag, "paywall", "seePlus"))
                            }
                        }
                        claimError?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
        }

        if (currentTier != null) {
            Text(
                text = plansText(languageTag, "paywall", "yourPlanIncludes"),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            DesktopPlanRegistry.benefits(currentTier, languageTag).forEach { benefit ->
                PlanBenefitSummaryRow(benefit)
            }
        }

        tiersAbove.forEach { tier ->
            val card = DesktopPlanRegistry.card(tier.id, languageTag)
            val prices = DesktopPlanRegistry.prices(tier, languageTag)
            val pass = if (tier == DesktopPlanTier.PLUS) DesktopPlanRegistry.payOncePass(languageTag) else null
            Surface(
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = card?.title ?: DesktopPlanRegistry.tierName(tier, languageTag),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    card?.detail?.takeIf { it.isNotBlank() }?.let { detail ->
                        Text(
                            text = detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    DesktopPlanRegistry.benefits(tier, languageTag).forEach { benefit ->
                        PlanBenefitSummaryRow(benefit)
                    }
                    HorizontalDivider(modifier = Modifier.padding(vertical = 2.dp))
                    prices.forEach { price ->
                        Text(
                            text = price.label,
                            style = if (price.highlighted) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodySmall,
                            fontWeight = if (price.highlighted) FontWeight.SemiBold else FontWeight.Normal,
                        )
                        if (price.highlighted && price.detail.isNotBlank()) {
                            Text(
                                text = price.detail,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (pass != null) {
                        Column(modifier = Modifier.padding(top = 2.dp)) {
                            Text(
                                text = pass.label,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = pass.rateDetail,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    Button(
                        onClick = { onOpenSheet(null, tier) },
                        modifier = Modifier.padding(top = 4.dp),
                    ) {
                        Text(
                            plansText(
                                languageTag,
                                "paywall",
                                if (tier == DesktopPlanTier.PRO) "seePro" else "seePlus",
                            ),
                        )
                    }
                }
            }
        }

        if (tiersAbove.isNotEmpty()) {
            Text(
                text = if (checkoutOpen) {
                    DesktopPlanRegistry.priceFootnote(languageTag)
                } else {
                    DesktopPlanRegistry.checkoutNotice(languageTag)
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        if (model.hasWebSubscription) {
            OutlinedButton(
                enabled = !model.managing,
                onClick = { scope.launch { model.manageSubscription(languageTag, onOpenUrl) } },
            ) {
                Text(plansText(languageTag, "actions", "manage"))
            }
            model.manageNote?.let { note ->
                Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
        }

        DesktopPlanRegistry.promises(languageTag).forEach { promise ->
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(promise.title, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                Text(
                    promise.detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (compareUrl.isNotBlank()) {
                Text(
                    text = plansText(languageTag, "paywall", "compareAll"),
                    style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.clickable { onOpenUrl(compareUrl) },
                )
            }
            if (legal.termsUrl.isNotBlank()) {
                Text(
                    text = legal.termsLabel,
                    style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clickable { onOpenUrl(legal.termsUrl) },
                )
            }
            if (legal.privacyUrl.isNotBlank()) {
                Text(
                    text = legal.privacyLabel,
                    style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clickable { onOpenUrl(legal.privacyUrl) },
                )
            }
        }
    }
}

/** Modal Plan Sheet (#1320) with tier switcher, benefits, price buttons, Pay once pass under Plus, and Terms/Privacy links. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopPlanSheet(
    model: DesktopPlanModel?,
    upsellId: String?,
    initialTier: DesktopPlanTier?,
    languageTag: String,
    onOpenUrl: (String) -> Boolean,
    onSyncThisDevice: (suspend () -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val tiers = DesktopPlanRegistry.tiersAbove(model?.plan)
    val defaultTier = initialTier ?: DesktopPlanRegistry.recommendedTier(upsellId, model?.plan)
    var selectedTier by remember(upsellId, initialTier) {
        mutableStateOf(if (defaultTier in tiers) defaultTier else tiers.firstOrNull() ?: DesktopPlanTier.PLUS)
    }
    var syncingDevice by remember { mutableStateOf(false) }
    var syncDeviceError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(upsellId, initialTier) {
        model?.clearNotes()
        model?.refresh()
    }

    val tier = if (selectedTier in tiers) selectedTier else tiers.firstOrNull() ?: DesktopPlanTier.PLUS
    val moment = remember(upsellId, languageTag) { upsellId?.let { DesktopPlanRegistry.upsell(it, languageTag) } }
    val card = remember(tier, languageTag) { DesktopPlanRegistry.card(tier.id, languageTag) }
    val benefits = remember(tier, languageTag) { DesktopPlanRegistry.benefits(tier, languageTag) }
    val prices = remember(tier, languageTag) { DesktopPlanRegistry.prices(tier, languageTag) }
    val pass = remember(tier, languageTag) {
        if (tier == DesktopPlanTier.PLUS) DesktopPlanRegistry.payOncePass(languageTag) else null
    }
    val checkoutOpen = DesktopPlanRegistry.checkoutOpen()
    val sells = checkoutOpen && model?.canCheckout == true
    val legal = remember(languageTag) { DesktopPlanRegistry.legalLinks(languageTag) }
    val compareUrl = remember { DesktopPlanRegistry.compareUrl() }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onDismiss()
                true
            } else {
                false
            }
        },
        onDismissRequest = onDismiss,
        title = {
            Text(moment?.title ?: (card?.title ?: plansText(languageTag, "name")))
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (moment != null) {
                    Text(
                        text = moment.detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (upsellId == "second_device" && model?.deviceNotSyncing == true && onSyncThisDevice != null) {
                        OutlinedButton(
                            enabled = !syncingDevice,
                            onClick = {
                                scope.launch {
                                    syncingDevice = true
                                    syncDeviceError = null
                                    try {
                                        onSyncThisDevice()
                                        model.refresh()
                                        onDismiss()
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (failure: Exception) {
                                        syncDeviceError = syncThisDeviceFailure(failure, languageTag)
                                    } finally {
                                        syncingDevice = false
                                    }
                                }
                            },
                        ) {
                            Text(plansText(languageTag, "actions", "syncThisDevice"))
                        }
                        syncDeviceError?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                    }
                } else {
                    Text(
                        text = plansText(languageTag, "headline"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                if (tiers.size > 1) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        tiers.forEach { option ->
                            val selected = option == tier
                            if (selected) {
                                Button(
                                    onClick = { selectedTier = option },
                                    modifier = Modifier.weight(1f),
                                ) {
                                    Text(DesktopPlanRegistry.tierName(option, languageTag))
                                }
                            } else {
                                OutlinedButton(
                                    onClick = { selectedTier = option },
                                    modifier = Modifier.weight(1f),
                                ) {
                                    Text(DesktopPlanRegistry.tierName(option, languageTag))
                                }
                            }
                        }
                    }
                }

                card?.detail?.takeIf { it.isNotBlank() }?.let { detail ->
                    Text(
                        text = detail,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    benefits.forEach { benefit ->
                        PlanBenefitSummaryRow(benefit)
                    }
                }

                Surface(
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (sells && model != null) {
                            val busy = model.buyingPriceId != null
                            prices.forEach { price ->
                                val onClick = {
                                    scope.launch {
                                        val outcome = model.checkout(price.id, languageTag, onOpenUrl)
                                        if (outcome == DesktopCheckoutOutcome.OPENED) {
                                            model.refresh()
                                        }
                                    }
                                    Unit
                                }
                                if (price.highlighted) {
                                    Button(
                                        enabled = !busy,
                                        onClick = onClick,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(modifier = Modifier.fillMaxWidth()) {
                                            Text(price.label, fontWeight = FontWeight.SemiBold)
                                            if (price.detail.isNotBlank()) {
                                                Text(price.detail, style = MaterialTheme.typography.bodySmall)
                                            }
                                        }
                                    }
                                } else {
                                    OutlinedButton(
                                        enabled = !busy,
                                        onClick = onClick,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(modifier = Modifier.fillMaxWidth()) {
                                            Text(price.label, fontWeight = FontWeight.SemiBold)
                                            if (price.detail.isNotBlank()) {
                                                Text(
                                                    price.detail,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            if (pass != null) {
                                HorizontalDivider()
                                OutlinedButton(
                                    enabled = !busy,
                                    onClick = {
                                        scope.launch {
                                            val outcome = model.checkout(pass.id, languageTag, onOpenUrl)
                                            if (outcome == DesktopCheckoutOutcome.OPENED) {
                                                model.refresh()
                                            }
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(modifier = Modifier.fillMaxWidth()) {
                                        Text("${pass.action} · ${pass.label}", fontWeight = FontWeight.SemiBold)
                                        Text(
                                            pass.rateDetail,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                }
                            }
                            model.buyNote?.let { note ->
                                Text(
                                    text = note,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error,
                                )
                            }
                            Text(
                                text = DesktopPlanRegistry.priceFootnote(languageTag),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            prices.forEach { price ->
                                Text(
                                    text = price.label,
                                    style = if (price.highlighted) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium,
                                    fontWeight = if (price.highlighted) FontWeight.SemiBold else FontWeight.Normal,
                                )
                                if (price.detail.isNotBlank()) {
                                    Text(
                                        text = price.detail,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            if (pass != null) {
                                HorizontalDivider()
                                Text(
                                    text = pass.title,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Medium,
                                )
                                Text(
                                    text = "${pass.label} · ${pass.rateDetail}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Text(
                                text = if (checkoutOpen) {
                                    plansText(languageTag, "paywall", "buyElsewhere")
                                } else {
                                    DesktopPlanRegistry.checkoutNotice(languageTag)
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    if (compareUrl.isNotBlank()) {
                        Text(
                            text = plansText(languageTag, "paywall", "compareAll"),
                            style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.clickable { onOpenUrl(compareUrl) },
                        )
                    }
                    if (legal.termsUrl.isNotBlank()) {
                        Text(
                            text = legal.termsLabel,
                            style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.clickable { onOpenUrl(legal.termsUrl) },
                        )
                    }
                    if (legal.privacyUrl.isNotBlank()) {
                        Text(
                            text = legal.privacyLabel,
                            style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.clickable { onOpenUrl(legal.privacyUrl) },
                        )
                    }
                }
            }
        },
        confirmButton = {
            Spacer(Modifier)
            TextButton(onClick = onDismiss) {
                Text(plansText(languageTag, "paywall", "done"))
            }
        },
    )
}

@Composable
private fun PlanBenefitSummaryRow(benefit: DesktopPlanBenefit) {
    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(
            text = benefit.title,
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            text = benefit.detail,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
