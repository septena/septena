package app.septena.android.billing

import android.app.Activity
import android.content.Context
import android.os.Build
import app.septena.android.BuildConfig
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.PurchasesConfiguration
import com.revenuecat.purchases.PurchaseParams
import com.revenuecat.purchases.PurchasesException
import com.revenuecat.purchases.PurchasesTransactionException
import com.revenuecat.purchases.awaitLogIn
import com.revenuecat.purchases.awaitOfferings
import com.revenuecat.purchases.awaitPurchase
import com.revenuecat.purchases.awaitRestore
import com.revenuecat.purchases.models.GoogleReplacementMode

/**
 * Google Play Billing through RevenueCat (ADR 0060, #176). The purchase binds
 * to the Septena account id as RevenueCat's app user id, and the RevenueCat
 * webhook writes the `google` entitlement row on the server. The app never
 * decides the plan: after a purchase it asks the server again.
 *
 * Play Billing runs only in a copy that Google Play installed. A sideloaded
 * copy (the tester APK) buys through web checkout instead (#43); a copy from
 * Play never links out of the store.
 */
object PlayBilling {
    private const val PLAY_INSTALLER = "com.android.vending"

    @Volatile
    private var configured = false

    private val key: String get() = BuildConfig.REVENUECAT_GOOGLE_API_KEY

    /** Google Play installed this copy of the app. */
    fun installedFromPlay(context: Context): Boolean = runCatching {
        val pm = context.packageManager
        val installer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            pm.getInstallSourceInfo(context.packageName).installingPackageName
        } else {
            @Suppress("DEPRECATION")
            pm.getInstallerPackageName(context.packageName)
        }
        installer == PLAY_INSTALLER
    }.getOrDefault(false)

    /** Play Billing can sell in this copy: Play installed it and the build has the key. */
    fun available(context: Context): Boolean = key.isNotBlank() && installedFromPlay(context)

    enum class Outcome { BOUGHT, CANCELLED, FAILED }

    /**
     * Buys [productId] for [userId]. [replacing] is the account's active Play
     * subscription, so a move between Plus and Pro replaces it with a
     * prorated charge instead of a second subscription.
     */
    suspend fun purchase(activity: Activity, userId: String, productId: String, replacing: String?): Outcome {
        if (key.isBlank()) return Outcome.FAILED
        return try {
            val purchases = signedInPurchases(activity.applicationContext, userId)
            val offering = purchases.awaitOfferings().current ?: return Outcome.FAILED
            // A Play subscription's id is "<product>:<base plan>"; a one-time product's is the product id.
            val pkg = offering.availablePackages.firstOrNull { it.product.id.substringBefore(':') == productId }
                ?: return Outcome.FAILED
            val params = PurchaseParams.Builder(activity, pkg).apply {
                if (replacing != null && replacing != productId) {
                    oldProductId(replacing)
                    googleReplacementMode(GoogleReplacementMode.CHARGE_PRORATED_PRICE)
                }
            }.build()
            purchases.awaitPurchase(params)
            Outcome.BOUGHT
        } catch (failure: PurchasesTransactionException) {
            if (failure.userCancelled) Outcome.CANCELLED else Outcome.FAILED
        } catch (failure: PurchasesException) {
            Outcome.FAILED
        }
    }

    /**
     * Restore Purchases: asks Google Play for the purchases of this Google account and hands them to
     * RevenueCat under [userId], as a purchase does. The webhook then writes the `google` row on the
     * server; the caller asks the server to pull them and reads the plan again. False on a failure.
     */
    suspend fun restore(context: Context, userId: String): Boolean {
        if (key.isBlank()) return false
        return try {
            signedInPurchases(context.applicationContext, userId).awaitRestore()
            true
        } catch (failure: PurchasesException) {
            false
        }
    }

    /**
     * The Play subscription center for [productId] (Manage Subscription), as the system subscription
     * sheet on Apple. A Play subscription id may carry its base plan ("<product>:<base plan>").
     */
    fun manageUrl(context: Context, productId: String): String =
        "https://play.google.com/store/account/subscriptions?sku=${productId.substringBefore(':')}&package=${context.packageName}"

    /** RevenueCat, configured once and logged in as the Septena account [userId]. */
    private suspend fun signedInPurchases(appContext: Context, userId: String): Purchases {
        if (!configured) {
            Purchases.configure(PurchasesConfiguration.Builder(appContext, key).appUserID(userId).build())
            configured = true
        }
        val purchases = Purchases.sharedInstance
        if (purchases.appUserID != userId) purchases.awaitLogIn(userId)
        return purchases
    }
}
