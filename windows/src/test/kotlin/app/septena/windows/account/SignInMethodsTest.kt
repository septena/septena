package app.septena.windows.account

import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySignInMethodIds
import app.septena.transport.AuthMethodEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SignInMethodsTest {
    @Test fun windowsOffersEveryRegistryMethodInRegistryOrder() {
        assertEquals(
            listOf("apple", "google", "microsoft", "email", "device"),
            signInRegistryOrder(RegistryPlatformIds.WINDOWS),
        )
    }

    @Test fun aFailedAnswerOffersDeviceApprovalOnly() {
        assertEquals(listOf(RegistrySignInMethodIds.DEVICE), visibleSignInMethods(null))
    }

    @Test fun aMethodTheServerDoesNotHaveIsHidden() {
        val entries = listOf(
            AuthMethodEntry(RegistrySignInMethodIds.APPLE, web = true),
            AuthMethodEntry(RegistrySignInMethodIds.EMAIL),
            AuthMethodEntry(RegistrySignInMethodIds.DEVICE),
        )
        assertEquals(
            listOf(RegistrySignInMethodIds.APPLE, RegistrySignInMethodIds.EMAIL, RegistrySignInMethodIds.DEVICE),
            visibleSignInMethods(entries),
        )
    }

    @Test fun aProviderWithoutWebSignInIsHidden() {
        val entries = listOf(
            AuthMethodEntry(RegistrySignInMethodIds.GOOGLE, native = true, web = false),
            AuthMethodEntry(RegistrySignInMethodIds.DEVICE),
        )
        assertEquals(listOf(RegistrySignInMethodIds.DEVICE), visibleSignInMethods(entries))
    }

    @Test fun anEmptyAnswerStillOffersDeviceApproval() {
        assertEquals(listOf(RegistrySignInMethodIds.DEVICE), visibleSignInMethods(emptyList()))
    }

    @Test fun theAppReturnUrlIsOneTheServerAccepts() {
        // backend/src/api/oidc.ts ALLOWED_APP_CALLBACKS.
        assertTrue(OIDC_CALLBACK_URL == "septena://auth/callback" || OIDC_CALLBACK_URL == "septask://auth/callback")
    }

    @Test fun everyMethodTitleComesFromTheRegistry() {
        for (id in signInRegistryOrder()) {
            assertTrue("$id has no title", signInMethodTitle(id, "en").isNotEmpty())
        }
        assertEquals("Continue with email", signInMethodTitle(RegistrySignInMethodIds.EMAIL, "en"))
        assertEquals("I use Septena on another device", signInMethodTitle(RegistrySignInMethodIds.DEVICE, "en"))
    }

    @Test fun signInCopyComesFromTheRegistry() {
        assertEquals("Sign in to Septena", signInText("en", "copy", "heading"))
        assertEquals("Send code", signInText("en", "email", "sendCode"))
        assertEquals("That code is wrong. You have 1 try left.", signInWrongCode(1, "en"))
        assertEquals("That code is wrong. You have 3 tries left.", signInWrongCode(3, "en"))
    }

    @Test fun anAddressIsCheckedBeforeACodeIsAskedFor() {
        assertTrue(looksLikeEmail("you@example.com"))
        assertTrue(!looksLikeEmail("you"))
        assertTrue(!looksLikeEmail("you@example"))
        assertTrue(!looksLikeEmail("you @example.com"))
        assertTrue(!looksLikeEmail("you@@example.com"))
    }
}
