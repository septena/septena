package app.septena.desktop

import app.septena.core.generated.RegistrySettingKeys
import app.septena.ui.FruitAccents
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.Properties

class DesktopSettingsTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-settings-test-")

    @After fun cleanUp() {
        tempDir.toFile().deleteRecursively()
    }

    @Test fun missingFileReturnsDefaults() {
        val store = DesktopPreferencesStore(tempDir.resolve("missing/preferences.properties"))
        assertEquals(
            DesktopPreferences(
                appearanceMode = DesktopAppearanceMode.System,
                accentId = FruitAccents.all.first().id,
            ),
            store.load(),
        )
    }

    @Test fun saveAndLoadRoundTripsModeAndAccentAndCreatesParentDirs() {
        val path = tempDir.resolve("nested/config/preferences.properties")
        val store = DesktopPreferencesStore(path)
        val saved = DesktopPreferences(
            appearanceMode = DesktopAppearanceMode.Dark,
            accentId = FruitAccents.persimmon.id,
        )
        store.save(saved)
        assertTrue(Files.isRegularFile(path))
        assertEquals(saved, store.load())

        val updated = DesktopPreferences(
            appearanceMode = DesktopAppearanceMode.Light,
            accentId = FruitAccents.all.last().id,
        )
        store.save(updated)
        assertEquals(updated, store.load())
    }

    @Test fun corruptFileFallsBackToDefaults() {
        val path = tempDir.resolve("corrupt.properties")
        Files.write(path, "appearanceMode=\\uZZZZ\naccentId=persimmon\n".toByteArray(StandardCharsets.UTF_8))
        val store = DesktopPreferencesStore(path)
        assertEquals(DesktopPreferences(), store.load())
    }

    @Test fun unknownAccentAndModeFallBackToDefaults() {
        val path = tempDir.resolve("unknown.properties")
        Files.writeString(path, "appearanceMode=sepia\naccentId=durian\n", StandardCharsets.UTF_8)
        val store = DesktopPreferencesStore(path)
        assertEquals(
            DesktopPreferences(
                appearanceMode = DesktopAppearanceMode.System,
                accentId = FruitAccents.all.first().id,
            ),
            store.load(),
        )
    }

    @Test fun appearanceModeFromWireLookup() {
        assertEquals(DesktopAppearanceMode.System, DesktopAppearanceMode.fromWire("system"))
        assertEquals(DesktopAppearanceMode.Light, DesktopAppearanceMode.fromWire("light"))
        assertEquals(DesktopAppearanceMode.Dark, DesktopAppearanceMode.fromWire("dark"))
        assertEquals(DesktopAppearanceMode.Dark, DesktopAppearanceMode.fromWire("  DARK  "))
        assertEquals(DesktopAppearanceMode.System, DesktopAppearanceMode.fromWire(null))
        assertEquals(DesktopAppearanceMode.System, DesktopAppearanceMode.fromWire(""))
        assertEquals(DesktopAppearanceMode.System, DesktopAppearanceMode.fromWire("high-contrast"))
    }

    @Test fun textSizeStepPersistsClampsAndScales() {
        val path = tempDir.resolve("textsize.properties")
        val store = DesktopPreferencesStore(path)

        store.save(DesktopPreferences(textSizeStep = 3))
        assertEquals(3, store.load().textSizeStep)
        assertEquals(1.25f, store.load().textScaleFactor(), 0.001f)

        // Clamp above max (4) and below min (-2) on save and load.
        store.save(DesktopPreferences(textSizeStep = 99))
        assertEquals(4, store.load().textSizeStep)
        assertEquals(1.35f, store.load().textScaleFactor(), 0.001f)

        Files.writeString(path, "textSizeStep=-9\n", StandardCharsets.UTF_8)
        val loaded = store.load()
        assertEquals(-2, loaded.textSizeStep)
        assertEquals(0.85f, loaded.textScaleFactor(), 0.001f)
    }

    @Test fun displayPreferencesRoundTrip() {
        val path = tempDir.resolve("display.properties")
        val store = DesktopPreferencesStore(path)
        val saved = DesktopPreferences(
            appearanceMode = DesktopAppearanceMode.Dark,
            accentId = FruitAccents.persimmon.id,
            textSizeStep = 1,
        )
        store.save(saved)
        assertEquals(saved, store.load())
    }

    @Test fun aiModeDefaultsToAutoAndRoundTripsUnderRegistryStorageKey() {
        assertEquals("septena.ai.mode", desktopAiModeStorageKey())

        val path = tempDir.resolve("ai-mode.properties")
        val store = DesktopPreferencesStore(path)
        val initial = store.load()
        assertEquals(DesktopAiMode.Auto, initial.aiMode)
        assertTrue(initial.aiModeAdmitsClaude())

        for (mode in listOf(DesktopAiMode.OnDeviceOnly, DesktopAiMode.Auto, DesktopAiMode.UseMyClaude)) {
            store.save(DesktopPreferences(aiMode = mode))
            val props = Properties().apply {
                Files.newBufferedReader(path, StandardCharsets.UTF_8).use { load(it) }
            }
            assertEquals(mode.wire, props.getProperty("septena.ai.mode"))
            val reloaded = store.load()
            assertEquals(mode, reloaded.aiMode)
            assertEquals(mode != DesktopAiMode.OnDeviceOnly, reloaded.aiModeAdmitsClaude())
            assertEquals(mode != DesktopAiMode.OnDeviceOnly, desktopAiModeAdmitsClaude(mode))
        }

        // Unknown wire values fall back to Auto.
        Files.writeString(path, "septena.ai.mode=cloudOnly\n", StandardCharsets.UTF_8)
        assertEquals(DesktopAiMode.Auto, store.load().aiMode)

        assertEquals(DesktopAiMode.OnDeviceOnly, DesktopAiMode.fromWire("onDeviceOnly"))
        assertEquals(DesktopAiMode.Auto, DesktopAiMode.fromWire("auto"))
        assertEquals(DesktopAiMode.UseMyClaude, DesktopAiMode.fromWire("  USEMYCLAUDE  "))
        assertEquals(DesktopAiMode.Auto, DesktopAiMode.fromWire(null))
        assertEquals(DesktopAiMode.Auto, DesktopAiMode.fromWire(""))
        assertEquals(DesktopAiMode.Auto, DesktopAiMode.fromWire("invalid"))
        assertFalse(DesktopAiMode.OnDeviceOnly.admitsClaude)
        assertTrue(DesktopAiMode.Auto.admitsClaude)
        assertTrue(DesktopAiMode.UseMyClaude.admitsClaude)
    }

    @Test fun aiModeRegistryOptionsAndCopyResolveNoModelDetails() {
        assertEquals("AI on this device", desktopSettingsPageTitle(AI_PREFERENCES_PAGE_ID, "", "en"))
        assertEquals("Where AI runs", settingSectionHeader(AI_PREFERENCES_PAGE_ID, "reach", "en"))
        val footer = settingSectionFooter(AI_PREFERENCES_PAGE_ID, "reach", "en")
        assertNotNull(footer)
        assertTrue(footer!!.contains("Septena never runs AI"))
        assertEquals("How AI helps with your tasks", settingItemLabel(AI_PREFERENCES_PAGE_ID, "ai_explainer", "en"))

        val options = desktopAiModeOptions("en")
        assertEquals(
            listOf(DesktopAiMode.OnDeviceOnly, DesktopAiMode.Auto, DesktopAiMode.UseMyClaude),
            options.map { it.mode },
        )
        assertEquals(
            listOf("On-device only", "Automatic", "Use my Claude"),
            options.map { it.title },
        )
        assertEquals(
            settingsCopy(RegistrySettingKeys.AI_MODE, "onDeviceOnlyNoModel", "en"),
            options[0].detail,
        )
        assertEquals(
            settingsCopy(RegistrySettingKeys.AI_MODE, "autoNoModel", "en"),
            options[1].detail,
        )
        assertEquals(
            "Prefer your connected Claude for reasoning (your account, your data). Septena still never runs AI on your tasks.",
            options[2].detail,
        )
        assertFalse(options[2].detail.contains("{app}"))
    }
}
