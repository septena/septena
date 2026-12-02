package app.septena.android.ui

import app.septena.core.BandTask
import app.septena.core.ListBands
import app.septena.core.generated.RegistryDestinationIds
import app.septena.ui.SeptenaIconKind
import app.septena.ui.TaskListItem

internal typealias TaskRowMetadataCatalog = app.septena.ui.TaskRowMetadataCatalog

internal fun destinationIconKind(destinationId: String): SeptenaIconKind = when (destinationId) {
    RegistryDestinationIds.TODAY -> SeptenaIconKind.Today
    RegistryDestinationIds.INBOX -> SeptenaIconKind.Inbox
    RegistryDestinationIds.REVIEW -> SeptenaIconKind.Review
    RegistryDestinationIds.AGENT -> SeptenaIconKind.Agent
    RegistryDestinationIds.UPCOMING -> SeptenaIconKind.Upcoming
    RegistryDestinationIds.REPEATING -> SeptenaIconKind.Repeating
    RegistryDestinationIds.ANYTIME -> SeptenaIconKind.Anytime
    RegistryDestinationIds.STARRED -> SeptenaIconKind.Starred
    RegistryDestinationIds.FADED -> SeptenaIconKind.Faded
    RegistryDestinationIds.LOGBOOK -> SeptenaIconKind.Logbook
    RegistryDestinationIds.RECENTLY_DELETED -> SeptenaIconKind.RecentlyDeleted
    else -> SeptenaIconKind.None
}

/** The row as the band rule reads it (ADR 0069): on Today (membership `isOnToday`) and faded (`fadedAt` set). */
internal fun TaskListItem.bandTask(): BandTask = BandTask(id, onToday = isOnToday, faded = isFaded)

/** The row's band for drag clamping: 0 on Today, 1 the rest, 2 faded (the core's rule). */
internal fun TaskListItem.bandIndex(): Int = ListBands.bandIndex(bandTask())
