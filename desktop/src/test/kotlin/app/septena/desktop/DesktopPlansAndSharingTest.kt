package app.septena.desktop

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncChange
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.TaskMutator
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import app.septena.transport.AccessHttpException
import app.septena.transport.ClientIdentity
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaShareClient
import app.septena.transport.SyncCredentials
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetSocketAddress
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Properties
import java.util.concurrent.CopyOnWriteArrayList

class DesktopPlansAndSharingTest {
    private val drivers = mutableListOf<JdbcSqliteDriver>()
    private val servers = mutableListOf<HttpServer>()

    private class StaticCredentials(private val token: String = "access-token") : SyncCredentials {
        override suspend fun accessToken(): String = token
        override suspend fun refreshAfterUnauthorized(): String? = null
    }

    private class FixedClock(
        private val instant: Instant = Instant.parse("2026-12-06T12:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = instant
        override fun today(): LocalDate = LocalDate.ofInstant(instant, ZoneOffset.UTC)
    }

    private fun openInMemoryStore(): SqlDelightTaskStore {
        val driver = JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY, Properties(), SeptenaDatabase.Schema)
        drivers += driver
        return SqlDelightTaskStore(SeptenaDatabase(driver))
    }

    private fun startServer(handler: (method: String, path: String, body: String) -> Pair<Int, String>): String {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { exchange ->
                val reqBody = exchange.requestBody.bufferedReader(Charsets.UTF_8).readText()
                val (status, respBody) = handler(exchange.requestMethod, exchange.requestURI.path, reqBody)
                val bytes = respBody.toByteArray(Charsets.UTF_8)
                exchange.sendResponseHeaders(status, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
            start()
        }
        servers += server
        return "http://127.0.0.1:${server.address.port}"
    }

    @After
    fun cleanUp() {
        drivers.forEach { it.close() }
        drivers.clear()
        servers.forEach { it.stop(0) }
        servers.clear()
    }

    @Test
    fun manageSubscriptionUrlHandlesPortal404AndInvalidResponses() = runBlocking {
        var nextStatus = 200
        var nextBody = """{"url":"https://billing.septena.app/portal/123"}"""
        val baseUrl = startServer { method, path, _ ->
            assertEquals("GET", method)
            assertEquals("/v1/entitlement/manage", path)
            nextStatus to nextBody
        }
        val client = SeptenaAccessClient(StaticCredentials(), "1.0.0", baseUrl, ClientIdentity.ANDROID)

        assertEquals("https://billing.septena.app/portal/123", client.manageSubscriptionUrl())

        nextStatus = 404
        nextBody = """{"error":"not_found"}"""
        assertNull(client.manageSubscriptionUrl())

        nextStatus = 200
        nextBody = ""
        assertNull(client.manageSubscriptionUrl())

        nextBody = """{"url":"http://insecure.example.com"}"""
        assertNull(client.manageSubscriptionUrl())
    }

    @Test
    fun planRegistryReadsTiersPricesPassUpsellsAndLegalLinks() {
        val plusPrices = DesktopPlanRegistry.prices(DesktopPlanTier.PLUS, "en")
        assertEquals(listOf("annual", "monthly"), plusPrices.map { it.id })
        assertTrue(plusPrices.first().highlighted)

        // Pro's prices stay in the registry, dormant (ADR 0093).
        val proPrices = DesktopPlanRegistry.prices(DesktopPlanTier.PRO, "en")
        assertEquals(listOf("pro_annual", "pro_monthly"), proPrices.map { it.id })

        // One paid plan is on sale (ADR 0093): no Pro, no pay-once pass.
        assertEquals(listOf(DesktopPlanTier.PLUS), DesktopPlanRegistry.tiersOnSale())
        assertNull(DesktopPlanRegistry.payOncePass("en"))

        val legal = DesktopPlanRegistry.legalLinks("en")
        assertEquals("https://septena.app/terms", legal.termsUrl)
        assertEquals("https://septena.app/privacy", legal.privacyUrl)
        assertTrue(legal.termsLabel.isNotBlank())
        assertTrue(legal.privacyLabel.isNotBlank())

        val shareUpsell = DesktopPlanRegistry.upsell("share_people_full", "en")
        assertNotNull(shareUpsell)
        assertEquals("plus", shareUpsell!!.plan)

        assertEquals(
            listOf(DesktopPlanTier.PLUS),
            DesktopPlanRegistry.tiersAbove(DesktopAccountPlan.Free(lapsed = false)),
        )
        assertEquals(
            emptyList<DesktopPlanTier>(),
            DesktopPlanRegistry.tiersAbove(DesktopAccountPlan.Plus(paidThroughMs = null, source = "stripe", isPro = false)),
        )
        assertEquals(DesktopPlanTier.PLUS, DesktopPlanRegistry.recommendedTier("share_people_full", DesktopAccountPlan.Free(lapsed = false)))
        assertEquals(
            emptyList<DesktopPlanTier>(),
            DesktopPlanRegistry.tiersAbove(DesktopAccountPlan.Plus(paidThroughMs = null, source = "stripe", isPro = true)),
        )
    }

    @Test
    fun premiumLanguageDrawsEveryBenefitGlyphTheMomentTierAndTheBrand() {
        // Every benefit icon in plans.json has its own glyph, and each path parses.
        for (tier in DesktopPlanTier.values()) {
            for (benefit in DesktopPlanRegistry.benefits(tier, "en")) {
                assertTrue("No glyph for ${benefit.icon}", benefit.icon in planGlyphPaths)
                assertEquals(benefit.icon, planGlyph(benefit.icon).name)
            }
        }
        assertEquals("plans.pro", planGlyph("plans.pro").name)

        // A moment's tier is its own plan (plans.json `upsells[].plan`).
        assertEquals(DesktopPlanTier.PLUS, DesktopPlanRegistry.upsell("share_people_full", "en")!!.tier())
        assertEquals(DesktopPlanTier.PLUS, DesktopPlanRegistry.upsell("file_elsewhere", "en")!!.tier())
        assertEquals("See Pro", seePlanLabel(DesktopPlanTier.PRO, "en"))

        // No plan has a memory window or a device limit (ADR 0091 §1): those moments are gone.
        assertNull(DesktopPlanRegistry.upsell("history_edge", "en"))
        assertNull(DesktopPlanRegistry.upsell("devices_full", "en"))

        // The brand is Persimmon under Colorful and the chosen fruit otherwise (Magic Plus color).
        val persimmon = app.septena.ui.FruitAccents.persimmon
        val colorful = app.septena.ui.FruitAccents.all.first { it.multicolor }
        assertEquals(persimmon.color(false), DesktopPlanBrand.resolve(dark = false, accentId = colorful.id).fill)
        val other = app.septena.ui.FruitAccents.all.first { !it.multicolor && it.id != persimmon.id }
        assertEquals(other.color(true), DesktopPlanBrand.resolve(dark = true, accentId = other.id).fill)
    }

    @Test
    fun planModelCheckoutHandlesSuccessOwnedElsewhereOwnedWebAndActivationRefresh() = runBlocking {
        val calls = CopyOnWriteArrayList<String>()
        var checkoutReply: () -> Pair<Int, String> = {
            200 to """{"url":"https://checkout.septena.app/session/abc"}"""
        }
        var entitlementJson = """{"active":false,"plan":"free","entitlements":[],"enforced":true,"device":{"syncing":true},"limits":{"devices":2,"attachmentsGB":0}}"""

        val baseUrl = startServer { method, path, body ->
            calls += "$method $path $body"
            when (path) {
                "/v1/entitlement/web-checkout" -> checkoutReply()
                "/v1/entitlement/manage" -> 200 to """{"url":"https://billing.septena.app/manage"}"""
                "/v1/entitlement/revenuecat/sync" -> 200 to "{}"
                "/v1/entitlement" -> 200 to entitlementJson
                else -> 404 to "{}"
            }
        }
        val client = SeptenaAccessClient(StaticCredentials(), "1.0.0", baseUrl)
        val model = DesktopPlanModel(client)
        val openedUrls = mutableListOf<String>()
        val openUrl: (String) -> Boolean = { url -> openedUrls += url; true }

        // 1. Direct checkout opens URL
        assertEquals(DesktopCheckoutOutcome.OPENED, model.checkout("annual", "en", openUrl))
        assertEquals(listOf("https://checkout.septena.app/session/abc"), openedUrls)

        // 2. HTTP 409 owned_elsewhere shows paywall.upgradeElsewhere copy
        checkoutReply = { 409 to """{"error":"owned_elsewhere"}""" }
        assertEquals(DesktopCheckoutOutcome.OWNED_ELSEWHERE, model.checkout("annual", "en", openUrl))
        assertEquals(plansText("en", "paywall", "upgradeElsewhere"), model.buyNote)

        // 3. owned_web calls manageSubscriptionUrl() and opens portal
        checkoutReply = { 409 to """{"error":"owned_web"}""" }
        assertEquals(DesktopCheckoutOutcome.OPENED, model.checkout("annual", "en", openUrl))
        assertEquals("https://billing.septena.app/manage", openedUrls.last())

        // 4. Window activation runs syncPurchases() then entitlement()
        entitlementJson = """{"active":true,"plan":"plus","entitlements":[{"source":"stripe","active":true,"plan":"plus","expiresAt":1800000000000}],"enforced":true,"device":{"syncing":true},"limits":{"attachmentsGB":10}}"""
        calls.clear()
        model.refreshOnWindowActivated()
        assertEquals(listOf("POST /v1/entitlement/revenuecat/sync {}", "GET /v1/entitlement "), calls)
        assertTrue(model.isPlusOrHigher)
        assertTrue(model.hasWebSubscription)
        assertFalse(model.isPaidPro)

        assertTrue(model.manageSubscription("en", openUrl))
        assertEquals("https://billing.septena.app/manage", openedUrls.last())
    }

    @Test
    fun sharingClientAndTokenResolutionCoverFullLifecycle() = runBlocking {
        val token = "sp_${"a".repeat(32)}.${"b".repeat(32)}"
        assertEquals(token, DesktopProjectSharing.resolveInviteToken("https://api.septena.app/join/$token"))
        assertEquals(token, DesktopProjectSharing.resolveInviteToken("septask://join/$token"))
        assertEquals(token, DesktopProjectSharing.resolveInviteToken("septena://join/$token"))
        assertEquals(token, DesktopProjectSharing.resolveInviteToken(token))
        assertNull(DesktopProjectSharing.resolveInviteToken("https://example.com/join/$token"))
        assertNull(DesktopProjectSharing.resolveInviteToken("not-a-token"))

        val shareJson = """{"id":"share_1","role":"owner","me":"m_owner","members":[{"id":"m_owner","name":"Alice","role":"owner"},{"id":"m_peer","name":"Bob","role":"editor"}]}"""
        val calls = CopyOnWriteArrayList<String>()
        val baseUrl = startServer { method, path, body ->
            calls += "$method $path $body"
            when {
                method == "POST" && path == "/v1/shares" -> 200 to """{"share":$shareJson}"""
                method == "GET" && path == "/v1/shares/share_1" ->
                    200 to """{"share":$shareJson,"invites":[{"id":"inv_1","expiresAt":1800000000000}]}"""
                method == "POST" && path == "/v1/shares/share_1/invites" ->
                    200 to """{"invite":{"id":"inv_2","expiresAt":1800000000000},"url":"https://api.septena.app/join/$token"}"""
                method == "DELETE" && path == "/v1/shares/share_1/invites/inv_1" -> 204 to ""
                method == "DELETE" && path == "/v1/shares/share_1/members/m_peer" -> 204 to ""
                method == "DELETE" && path == "/v1/shares/share_1" -> 204 to ""
                method == "POST" && path == "/v1/shares/preview" -> 200 to """{"title":"Trip","from":"Alice"}"""
                method == "POST" && path == "/v1/shares/join" -> 200 to "{}"
                else -> 404 to """{"error":"not_found"}"""
            }
        }
        val access = SeptenaAccessClient(StaticCredentials(), "1.0.0", baseUrl)
        val shareClient = SeptenaShareClient(access)

        val created = shareClient.create("proj_1", "Alice")
        assertEquals("share_1", created.id)
        assertTrue(created.isOwner)
        assertEquals(2, created.members.size)

        val details = shareClient.details("share_1")
        assertEquals(1, details.invites.size)

        val newInvite = shareClient.invite("share_1")
        assertEquals("inv_2", newInvite.invite.id)
        assertEquals("https://api.septena.app/join/$token", newInvite.url)

        shareClient.revokeInvite("share_1", "inv_1")
        shareClient.endMembership("share_1", "m_peer")
        shareClient.stop("share_1")

        val preview = shareClient.preview(token)
        assertEquals("Trip", preview.title)
        assertEquals("Alice", preview.from)

        shareClient.join(token, "Bob")
        assertTrue(calls.any { it.startsWith("POST /v1/shares/join") })

        val error402 = AccessHttpException(402, """{"error":"share_people_full","upsell":"share_people_full"}""")
        assertTrue(DesktopProjectSharing.errorMessage(error402, "en").contains("Plus"))
        // A paid account at its limit gets no upsell: the server's message shows, with no plan pitch.
        val pro402 = AccessHttpException(402, """{"error":"share_people_full","upsell":null,"message":"This plan shares your projects with up to 10 people."}""")
        assertEquals("This plan shares your projects with up to 10 people.", DesktopProjectSharing.errorMessage(pro402, "en"))
    }

    @Test
    fun sharedProjectSurfacesAssigneesAndWritesAssignedToField() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val ids = UuidTaskIdGenerator()
        val entities = RegistryEntityMutator(store, clock, ids)
        val tasks = TaskMutator(store, clock, ids, sourceClient = "Septena Desktop")

        val shareField = JsonValue.ObjectValue(
            mapOf(
                "id" to JsonValue.StringValue("share_1"),
                "role" to JsonValue.StringValue("owner"),
                "me" to JsonValue.StringValue("m_me"),
                "members" to JsonValue.ArrayValue(
                    listOf(
                        JsonValue.ObjectValue(
                            mapOf(
                                "id" to JsonValue.StringValue("m_me"),
                                "name" to JsonValue.StringValue("Alice"),
                                "role" to JsonValue.StringValue("owner"),
                            ),
                        ),
                        JsonValue.ObjectValue(
                            mapOf(
                                "id" to JsonValue.StringValue("m_bob"),
                                "name" to JsonValue.StringValue("Bob"),
                                "role" to JsonValue.StringValue("editor"),
                            ),
                        ),
                    ),
                ),
            ),
        )

        val createdProject = entities.create(
            RegistryEntityNames.PROJECT,
            mapOf(
                RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Shared Launch"),
                RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
            ),
        )
        store.applyPullPage(
            SyncPullPage(
                changes = listOf(
                    SyncChange(
                        RegistryEntityNames.PROJECT,
                        createdProject.fields + mapOf(
                            "id" to JsonValue.StringValue(createdProject.id),
                            "rev" to JsonValue.IntegerValue(1L),
                            RegistryEntityFields.Project.SHARE to shareField,
                        ),
                    ),
                ),
                nextSince = 1L,
                hasMore = false,
            ),
            clock.now(),
        )
        val project = checkNotNull(store.record(RegistryEntityNames.PROJECT, createdProject.id))
        val selfTask = tasks.create(title = "My task", project = project.id)
        val bobTask = tasks.create(title = "Bob task", project = project.id)

        val updatedSelf = DesktopProjectSharing.assignTask(tasks, selfTask.id, "m_me")!!
        assertEquals("m_me", updatedSelf.fields[RegistryEntityFields.Task.ASSIGNED_TO].stringValue())

        val updatedBob = DesktopProjectSharing.assignTask(tasks, bobTask.id, "m_bob")!!
        assertEquals("m_bob", updatedBob.fields[RegistryEntityFields.Task.ASSIGNED_TO].stringValue())

        val pulledBobTask = tasks.create(title = "Bob self-assigned task", project = project.id)
        store.applyPullPage(
            SyncPullPage(
                changes = listOf(
                    SyncChange(
                        RegistryEntityNames.TASK,
                        pulledBobTask.fields + mapOf(
                            "id" to JsonValue.StringValue(pulledBobTask.id),
                            "rev" to JsonValue.IntegerValue(2L),
                            RegistryEntityFields.Task.ASSIGNED_TO to JsonValue.StringValue("m_bob"),
                            RegistryEntityFields.Task.ASSIGNED_BY to JsonValue.StringValue("m_bob"),
                        ),
                    ),
                ),
                nextSince = 2L,
                hasMore = false,
            ),
            clock.now(),
        )

        val lists = desktopTaskLists(
            records = store.activeTasks(),
            places = desktopPlaces(emptyList(), listOf(project), store.activeTasks()),
            clock = clock,
            languageTag = "en",
            catalog = app.septena.ui.TaskRowMetadataCatalog.load(store),
            projectRecords = listOf(project),
        )

        val share = lists.projectShares[project.id]
        assertNotNull(share)
        assertEquals("share_1", share!!.id)

        val projectRows = lists.rows(DesktopLocation.Project(project.id))
        val selfProjectRow = projectRows.single { it.id == selfTask.id }
        val bobProjectRow = projectRows.single { it.id == bobTask.id }
        val pulledBobRow = projectRows.single { it.id == pulledBobTask.id }
        assertTrue(selfProjectRow.canAssign)
        assertTrue(bobProjectRow.canAssign)
        assertTrue(pulledBobRow.canAssign)
        assertEquals("You", selfProjectRow.assigneeName)
        // Assigning to Bob from the current user promotes the pill to "Waiting on Bob" (TaskRowMetadata.waitingCoversAssignee).
        assertTrue(bobProjectRow.isWaiting)
        assertEquals("Waiting on Bob", bobProjectRow.waitingText)
        assertNull(bobProjectRow.assigneeName)
        // A task assigned to Bob by someone else shows Bob's assignee pill without Waiting.
        assertFalse(pulledBobRow.isWaiting)
        assertEquals("Bob", pulledBobRow.assigneeName)

        // Outside the project (Anytime): self-assigned task hides own assignee pill; Bob's task is excluded from personal Anytime.
        val anytimeRows = lists.rows(RegistryDestinationIds.ANYTIME)
        val selfAnytimeRow = anytimeRows.single { it.id == selfTask.id }
        assertTrue(selfAnytimeRow.canAssign)
        assertNull(selfAnytimeRow.assigneeName)
        assertFalse(anytimeRows.any { it.id == bobTask.id })

        // Unassigning clears ASSIGNED_TO
        val unassigned = DesktopProjectSharing.assignTask(tasks, selfTask.id, null)!!
        assertNull(unassigned.fields[RegistryEntityFields.Task.ASSIGNED_TO].stringValue())
    }
}
