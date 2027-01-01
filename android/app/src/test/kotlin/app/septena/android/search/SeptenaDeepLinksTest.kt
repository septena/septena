package app.septena.android.search

import app.septena.android.widgets.WidgetLaunchAction
import app.septena.core.generated.RegistryDestinationIds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SeptenaDeepLinksTest {
    @Test
    fun buildsAndParsesTaskProjectAndAreaDeepLinks() {
        val taskUri = SeptenaDeepLinks.taskUri("task-123")
        assertEquals("septena://task/task-123", taskUri)
        assertEquals(
            WidgetLaunchAction.OpenTask(taskId = "task-123", destinationId = null),
            SeptenaDeepLinks.parse(taskUri),
        )

        val projectUri = SeptenaDeepLinks.projectUri("proj-456")
        assertEquals("septena://project/proj-456", projectUri)
        assertEquals(
            WidgetLaunchAction.OpenDestination("project:proj-456"),
            SeptenaDeepLinks.parse(projectUri),
        )

        val areaUri = SeptenaDeepLinks.areaUri("area-789")
        assertEquals("septena://area/area-789", areaUri)
        assertEquals(
            WidgetLaunchAction.OpenDestination("area:area-789"),
            SeptenaDeepLinks.parse(areaUri),
        )
    }

    @Test
    fun parsesShortcutRoutesAndTrailingSlash() {
        assertEquals(
            WidgetLaunchAction.OpenDestination(RegistryDestinationIds.TODAY),
            SeptenaDeepLinks.parse(SeptenaDeepLinks.TODAY_URI),
        )
        assertEquals(
            WidgetLaunchAction.QuickAdd(today = false),
            SeptenaDeepLinks.parse(SeptenaDeepLinks.NEW_TASK_URI),
        )
        assertEquals(
            WidgetLaunchAction.OpenTask(taskId = "abc", destinationId = null),
            SeptenaDeepLinks.parse("septena://task/abc/"),
        )
    }

    @Test
    fun roundTripsEncodedIdsAndRejectsInvalidOrOtherRoutes() {
        val encodedUri = SeptenaDeepLinks.taskUri("id with space/slash")
        assertEquals(
            WidgetLaunchAction.OpenTask(taskId = "id with space/slash", destinationId = null),
            SeptenaDeepLinks.parse(encodedUri),
        )

        assertNull(SeptenaDeepLinks.parse(null))
        assertNull(SeptenaDeepLinks.parse(""))
        assertNull(SeptenaDeepLinks.parse("septena://task/"))
        assertNull(SeptenaDeepLinks.parse("septena://project"))
        assertNull(SeptenaDeepLinks.parse("septena://area/   "))
        assertNull(SeptenaDeepLinks.parse("septena://join/sp_token"))
        assertNull(SeptenaDeepLinks.parse("septena://auth/callback?oidc_code=123"))
        assertNull(SeptenaDeepLinks.parse("https://septena.app/task/123"))
    }
}
