package app.septena.desktop

import app.septena.ui.FruitAccents
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.nio.file.Files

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

        Files.writeString(path, "textSizeStep=-9\ntasksTitleLines=10\n", StandardCharsets.UTF_8)
        val loaded = store.load()
        assertEquals(-2, loaded.textSizeStep)
        assertEquals(0.85f, loaded.textScaleFactor(), 0.001f)
        assertEquals(3, loaded.tasksTitleLines)
    }

    @Test fun displayPreferencesRoundTrip() {
        val path = tempDir.resolve("display.properties")
        val store = DesktopPreferencesStore(path)
        val saved = DesktopPreferences(
            appearanceMode = DesktopAppearanceMode.Dark,
            accentId = FruitAccents.persimmon.id,
            textSizeStep = 1,
            todayShowCompleted = false,
            tasksShowFaded = false,
            sidebarCounts = false,
            tasksTitleLines = 1,
        )
        store.save(saved)
        assertEquals(saved, store.load())
    }
}
