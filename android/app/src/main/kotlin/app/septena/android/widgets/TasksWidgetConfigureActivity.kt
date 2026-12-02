package app.septena.android.widgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import app.septena.android.SeptenaAndroidApp
import app.septena.android.ui.SeptenaAndroidTheme
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryWidgets
import kotlinx.coroutines.launch

/** One list the widget can show, with the title the app shows for it. */
private data class ListChoice(val key: String, val title: String)

/** The Tasks widget's options, in the order of registry/widgets.json `options`. Every change saves at once. */
class TasksWidgetConfigureActivity : ComponentActivity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        appWidgetId = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // The widget stays on the home screen if the person leaves with Back: the options are optional.
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId))
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            setResult(Activity.RESULT_CANCELED)
            finish()
            return
        }
        val app = application as SeptenaAndroidApp
        val languageTag = resources.configuration.locales[0].toLanguageTag()
        val manager = AppWidgetManager.getInstance(this)
        val initial = TasksWidgetPrefs.resolve(this, manager, appWidgetId)

        setContent {
            SeptenaAndroidTheme(app.graph.appearance) {
                var config by remember { mutableStateOf(initial) }
                var lists by remember { mutableStateOf(emptyList<ListChoice>()) }
                var tags by remember { mutableStateOf(emptyList<ListChoice>()) }
                LaunchedEffect(Unit) {
                    val store = app.graph.taskStore
                    fun title(record: app.septena.core.SyncRecord, field: String) =
                        (record.fields[field] as? JsonValue.StringValue)?.value.orEmpty()
                    val smart = RegistryWidgets.LIST_DESTINATIONS.map {
                        ListChoice(WidgetListTarget.smart(it).key, RegistryCatalog.destinationTitle(it, languageTag).orEmpty())
                    }
                    // Projects and areas, in the registry's order of places; Inbox is never a choice.
                    val places = RegistryWidgets.LIST_PLACES.flatMap { place ->
                        when (place) {
                            WidgetListTarget.PROJECT -> store.records(RegistryEntityNames.PROJECT)
                                .filter { it.deletedAt == null }
                                .map { ListChoice("$place:${it.id}", title(it, RegistryEntityFields.Project.TITLE)) }
                            else -> store.records(RegistryEntityNames.AREA)
                                .filter { it.deletedAt == null }
                                .map {
                                    val emoji = (it.fields[RegistryEntityFields.Area.EMOJI] as? JsonValue.StringValue)?.value
                                    val label = title(it, RegistryEntityFields.Area.TITLE)
                                    ListChoice("$place:${it.id}", if (emoji.isNullOrBlank()) label else "$emoji $label")
                                }
                        }
                    }
                    lists = smart + places
                    tags = store.records(RegistryEntityNames.TAG)
                        .filter { it.deletedAt == null }
                        .map { ListChoice(it.id, title(it, RegistryEntityFields.Tag.NAME)) }
                        .filter { it.title.isNotBlank() }
                }
                fun change(next: TasksWidgetConfig) {
                    config = next
                    TasksWidgetPrefs.save(this, appWidgetId, next)
                    lifecycleScope.launch { SeptenaWidgetUpdater.refreshAll(this@TasksWidgetConfigureActivity) }
                }
                fun text(english: String) = RegistryCatalog.localizedString(english, languageTag) ?: english

                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Column(
                        Modifier
                            .systemBarsPadding()
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(20.dp),
                    ) {
                        for (option in RegistryWidgets.OPTIONS) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                when (option.type) {
                                    "bool" -> {
                                        val checked = if (option.id == TasksWidgetConfig.OPTION_SHOW_COMPLETED) config.showCompleted else config.hideSubtitle
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Text(text(option.title), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                                            Switch(
                                                checked = checked,
                                                onCheckedChange = { on ->
                                                    change(
                                                        if (option.id == TasksWidgetConfig.OPTION_SHOW_COMPLETED) config.copy(showCompleted = on)
                                                        else config.copy(hideSubtitle = on),
                                                    )
                                                },
                                            )
                                        }
                                    }
                                    "enum" -> {
                                        Text(text(option.title), style = MaterialTheme.typography.titleSmall)
                                        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                                            option.values.forEachIndexed { index, value ->
                                                SegmentedButton(
                                                    selected = config.density == value.id,
                                                    onClick = { change(config.copy(density = value.id)) },
                                                    shape = SegmentedButtonDefaults.itemShape(index, option.values.size),
                                                ) { Text(text(value.title)) }
                                            }
                                        }
                                    }
                                    "tag" -> {
                                        Text(text(option.title), style = MaterialTheme.typography.titleSmall)
                                        option.detail?.let {
                                            Text(text(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        }
                                        // A chip you tap again clears the tag.
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            for (tag in tags) {
                                                FilterChip(
                                                    selected = config.tag == tag.key,
                                                    onClick = { change(config.copy(tag = if (config.tag == tag.key) null else tag.key)) },
                                                    label = { Text(tag.title) },
                                                )
                                            }
                                        }
                                    }
                                    else -> {
                                        Text(text(option.title), style = MaterialTheme.typography.titleSmall)
                                        for (choice in lists) {
                                            Row(
                                                Modifier
                                                    .fillMaxWidth()
                                                    .clickable { change(config.copy(list = choice.key)) },
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                RadioButton(selected = config.list == choice.key, onClick = { change(config.copy(list = choice.key)) })
                                                Text(choice.title, style = MaterialTheme.typography.bodyLarge)
                                            }
                                        }
                                    }
                                }
                            }
                            HorizontalDivider()
                        }
                        TextButton(onClick = { finish() }, modifier = Modifier.align(Alignment.End)) {
                            Text(text("Done"))
                        }
                    }
                }
            }
        }
    }
}
