package app.septena.android.widgets

import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryWidgets

/** The words of the Quick Add and Do widgets and of the three tiles, from `registry/widgets.json`. */
internal object WidgetControlCopy {
    const val QUICK_ADD = "quickAdd"
    const val TODAY = "today"
    const val DO = "do"

    private fun localized(english: String, languageTag: String): String =
        RegistryCatalog.localizedString(english, languageTag) ?: english

    fun controlTitle(id: String, languageTag: String): String =
        localized(RegistryWidgets.CONTROLS.firstOrNull { it.id == id }?.title.orEmpty(), languageTag)

    fun kindTitle(id: String, languageTag: String): String =
        localized(RegistryWidgets.KINDS.firstOrNull { it.id == id }?.title.orEmpty(), languageTag)

    fun nothingInDo(languageTag: String): String = localized(RegistryWidgets.COPY_NOTHING_IN_DO, languageTag)

    fun signedOut(languageTag: String): String = localized(RegistryWidgets.COPY_SIGNED_OUT, languageTag)

    fun doneTitle(languageTag: String): String =
        RegistryCatalog.actionTitle(RegistryActionIds.DO_DONE, languageTag = languageTag).orEmpty()

    fun stopTitle(languageTag: String): String =
        RegistryCatalog.actionTitle(RegistryActionIds.DO_STOP, languageTag = languageTag).orEmpty()
}
