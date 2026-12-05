package app.septena.desktop.platform.linux

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import java.util.Base64

class XdgDesktopPathsTest {
    /** XDG paths and 0700 modes are Linux facts: skip on a file system without POSIX paths (the Windows CI job). */
    @Before fun posixOnly() {
        assumeTrue(FileSystems.getDefault().supportedFileAttributeViews().contains("posix"))
    }

    @Test fun xdgOverridesWin() {
        val paths = XdgDesktopPaths(mapOf("XDG_DATA_HOME" to "/data", "XDG_CACHE_HOME" to "/cache", "XDG_CONFIG_HOME" to "/conf", "XDG_STATE_HOME" to "/state"), "/home/u")
        assertEquals("/data/septena", paths.dataRoot.toString())
        assertEquals("/cache/septena", paths.cacheRoot.toString())
        assertEquals("/conf/septena", paths.configRoot.toString())
        assertEquals("/state/septena", paths.stateRoot.toString())
    }

    @Test fun specDefaultsApplyWhenUnsetEmptyOrRelative() {
        val paths = XdgDesktopPaths(mapOf("XDG_DATA_HOME" to "", "XDG_CACHE_HOME" to "relative/path"), "/home/u")
        assertEquals("/home/u/.local/share/septena", paths.dataRoot.toString())
        assertEquals("/home/u/.cache/septena", paths.cacheRoot.toString())
        assertEquals("/home/u/.config/septena", paths.configRoot.toString())
        assertEquals("/home/u/.local/state/septena", paths.stateRoot.toString())
    }

    @Test fun accountDirectoriesAreHashedIsolatedAndPrivate() {
        val base = Files.createTempDirectory("septena-xdg-test")
        val paths = XdgDesktopPaths(mapOf("XDG_DATA_HOME" to base.resolve("data").toString(), "XDG_CACHE_HOME" to base.resolve("cache").toString()), base.toString())
        val a = paths.accountDirectory("account-a")
        val b = paths.accountDirectory("account-b")
        assertTrue(a != b)
        assertEquals(64, a.fileName.toString().length)
        assertEquals(a, paths.accountDirectory("account-a"))
        val cache = paths.cacheDirectory()
        for (dir in listOf(a, b, a.parent, paths.dataRoot, cache)) {
            assertEquals("rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(dir)))
        }
    }

    @Test fun blankAccountIsRejected() {
        try { XdgDesktopPaths(emptyMap(), "/home/u").accountDirectory(" "); fail() } catch (_: IllegalArgumentException) {}
    }
}

class LinuxSystemBridgeTest {
    @Test fun onlyHttpUrlsBuildACommand() {
        assertEquals(listOf("xdg-open", "https://septena.app/a?b=c"), LinuxSystemBridge.openCommand("https://septena.app/a?b=c"))
        assertEquals("xdg-open", LinuxSystemBridge.openCommand("http://example.com").first())
        for (bad in listOf("file:///etc/passwd", "javascript:alert(1)", "ftp://x.test", "septena.app", "https://", "--help", "https://a b")) {
            try { LinuxSystemBridge.openCommand(bad); fail("accepted $bad") } catch (_: IllegalArgumentException) {}
        }
    }

    @Test fun missingXdgOpenIsReportedClearly() {
        val bridge = LinuxSystemBridge { _, _ -> throw SecretServiceUnavailableException("no") }
        try { bridge.openExternalUrl("https://septena.app"); fail() } catch (error: IllegalStateException) {
            assertTrue(error.message!!.contains("xdg-utils"))
        }
    }
}

class LibsecretVaultTest {
    private class FakeRunner(val reply: (List<String>) -> ProcessResult) : ProcessRunner {
        val calls = mutableListOf<Pair<List<String>, ByteArray?>>()
        override fun run(command: List<String>, stdin: ByteArray?): ProcessResult { calls += command to stdin; return reply(command) }
    }

    @Test fun commandsKeyByServiceAndHashedAccountAndKeepSecretsOffArgv() {
        val hash = XdgDesktopPaths.accountFolder("acct")
        assertEquals(listOf("secret-tool", "lookup", "service", LibsecretVault.SERVICE, "account", hash), LibsecretVault.lookupCommand("acct"))
        assertEquals(listOf("secret-tool", "clear", "service", LibsecretVault.SERVICE, "account", hash), LibsecretVault.clearCommand("acct"))
        val runner = FakeRunner { ProcessResult(0, "", "") }
        LibsecretVault(runner).write("acct", byteArrayOf(1, 2, 3))
        val (command, stdin) = runner.calls.single()
        assertEquals(LibsecretVault.storeCommand("acct"), command)
        assertTrue(command.none { it.contains("AQID") })
        assertArrayEquals(Base64.getEncoder().encode(byteArrayOf(1, 2, 3)), stdin)
    }

    @Test fun readDecodesBase64AndMissingItemIsNull() {
        val payload = byteArrayOf(9, 8, 7)
        assertArrayEquals(payload, LibsecretVault(FakeRunner { ProcessResult(0, Base64.getEncoder().encodeToString(payload) + "\n", "") }).read("a"))
        assertNull(LibsecretVault(FakeRunner { ProcessResult(1, "", "") }).read("a"))
    }

    @Test fun serviceErrorsFailClosedWithAnActionableMessage() {
        val down = FakeRunner { ProcessResult(1, "", "secret-tool: Cannot autolaunch D-Bus without X11 \$DISPLAY") }
        val vault = LibsecretVault(down)
        for (call in listOf({ vault.read("a") }, { vault.write("a", byteArrayOf(1)) }, { vault.delete("a") })) {
            try { call(); fail() } catch (error: SecretServiceUnavailableException) {
                assertTrue(error.message!!.contains("unlock"))
            }
        }
        val missingTool = LibsecretVault { _, _ -> throw SecretServiceUnavailableException("Could not start secret-tool") }
        try { missingTool.read("a"); fail() } catch (_: SecretServiceUnavailableException) {}
    }

    @Test fun corruptStoredValueIsRejected() {
        try { LibsecretVault(FakeRunner { ProcessResult(0, "!!notbase64!!", "") }).read("a"); fail() } catch (_: IllegalStateException) {}
    }

    @Test fun realKeyringRoundTripWhenAvailable() {
        assumeTrue(System.getProperty("os.name").startsWith("Linux", ignoreCase = true))
        assumeTrue(System.getenv("SEPTENA_TEST_REAL_KEYRING") == "1")
        val vault = LibsecretVault()
        val account = "libsecret-contract-${System.nanoTime()}"
        try {
            vault.write(account, byteArrayOf(4, 5, 6))
            assertArrayEquals(byteArrayOf(4, 5, 6), vault.read(account))
        } finally { vault.delete(account) }
        assertNull(vault.read(account))
    }
}
