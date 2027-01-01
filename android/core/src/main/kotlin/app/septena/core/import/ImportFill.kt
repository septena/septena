package app.septena.core.importing

import java.time.Instant

/**
 * One "Fill in" run on a batch: how many tasks got each field (docs/MOVING_IN_SPEC.md I5).
 */
data class ImportFillRecord(
    val date: Instant,
    val checklists: Int = 0,
    val tags: Int = 0,
    val stars: Int = 0,
) {
    val isEmpty: Boolean
        get() = checklists == 0 && tags == 0 && stars == 0
}

/**
 * "Fill in" rules (docs/MOVING_IN_SPEC.md I5). Pure logic matching Apple's `ImportFill`.
 */
object ImportFill {
    /** The fields a task carries since I5 (checklist, tags, star). The planner reports these as `mapped`. */
    val mappedFields: Set<String> = setOf("checklist", "tags", "starred")

    /** What the bundle holds for one task. */
    data class Source(
        val checklistCount: Int = 0,
        val tagCount: Int = 0,
        val starred: Boolean = false,
    )

    /** What the task holds now. Null means the task is gone or in Recently Deleted. */
    data class Current(
        val hasChecklist: Boolean = false,
        val hasTags: Boolean = false,
        val starred: Boolean = false,
    )

    data class Decision(
        val checklist: Boolean = false,
        val tags: Boolean = false,
        val star: Boolean = false,
    ) {
        val any: Boolean get() = checklist || tags || star
    }

    /**
     * A field is set only when the bundle has a value, the batch did not
     * already write it ([alreadyWritten]), and the task has nothing there now.
     */
    fun decide(
        source: Source,
        current: Current?,
        alreadyWritten: Set<String>,
    ): Decision {
        if (current == null) return Decision()
        return Decision(
            checklist = source.checklistCount > 0 && !current.hasChecklist && "checklist" !in alreadyWritten,
            tags = source.tagCount > 0 && !current.hasTags && "tags" !in alreadyWritten,
            star = source.starred && !current.starred && "starred" !in alreadyWritten,
        )
    }
}
