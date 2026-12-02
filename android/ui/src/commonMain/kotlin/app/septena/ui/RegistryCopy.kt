package app.septena.ui

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryCountPhraseIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// Registry phrases a row needs on every Compose platform (Android and Windows share this file).

/**
 * A count phrase from surfaces.json `prompts.countPhrases` ("3 agents"). The
 * localization entry for the `other` form holds the plural forms per language.
 */
fun countPhrase(id: String, count: Int, languageTag: String): String {
    val prompts = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    val phrases = (prompts?.fields?.get("countPhrases") as? JsonValue.ArrayValue)?.values.orEmpty()
    val phrase = phrases.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue
    val label = phrase?.fields?.get("label") as? JsonValue.ObjectValue ?: return count.toString()
    return registryPlural(label, count, languageTag)
}

/**
 * A registry plural (`{one, other}`), localized, with `{count}` filled. The localization entry for the
 * `other` form holds the plural forms per language.
 */
fun registryPlural(label: JsonValue.ObjectValue, count: Int, languageTag: String): String {
    val other = label.fields["other"].stringValue().orEmpty()
    val forms = localizedPluralForms(other, languageTag) ?: label
    val form = (if (count == 1) forms.fields["one"].stringValue() else null)
        ?: forms.fields["other"].stringValue()
        ?: other
    return form.replace("{count}", count.toString())
}

private fun localizedPluralForms(key: String, languageTag: String): JsonValue.ObjectValue? {
    val translations = RegistryCatalog.document("localizations")
    val locale = translations.fields.keys.firstOrNull { it.equals(languageTag, ignoreCase = true) }
        ?: translations.fields.keys.firstOrNull {
            it.substringBefore('-').equals(languageTag.substringBefore('-'), ignoreCase = true)
        }
    fun forms(tag: String?): JsonValue.ObjectValue? {
        val table = tag?.let { translations.fields[it] } as? JsonValue.ObjectValue ?: return null
        val entry = table.fields[key] as? JsonValue.ObjectValue ?: return null
        return entry.fields["forms"] as? JsonValue.ObjectValue
    }
    return forms(locale) ?: forms("en")
}

/** A field of the `waiting` surface by its dotted path ("label.format"), localized. */
fun waitingField(path: String, languageTag: String): String {
    var node: JsonValue? = RegistryCatalog.surface(RegistrySurfaceIds.WAITING)
    for (key in path.split('.')) node = (node as? JsonValue.ObjectValue)?.fields?.get(key)
    val raw = node.stringValue().orEmpty()
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}

/**
 * "Waiting on Anna · 5 days". A wait that started today shows the name alone: "0 days" says
 * nothing.
 */
fun waitingLabel(name: String, since: String?, today: LocalDate, languageTag: String): String {
    val base = waitingField("label.format", languageTag).replace("{name}", name)
    val start = since?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() } ?: return base
    val days = ChronoUnit.DAYS.between(start, today).toInt()
    if (days <= 0) return base
    return "$base · ${countPhrase(RegistryCountPhraseIds.WAITING_DAYS, days, languageTag)}"
}

/** One line of surfaces.json `sharing.copy` by its id, localized; empty when the registry has none. */
fun sharingCopyText(id: String, languageTag: String): String {
    val sharing = RegistryCatalog.document("surfaces").fields["sharing"] as? JsonValue.ObjectValue
    val entries = (sharing?.fields?.get("copy") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue
    val raw = entry?.fields?.get("label").stringValue() ?: return ""
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}
