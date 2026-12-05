# 0084. A restore revives a deleted task on the backend

- Status: accepted (2026-12-06)
- Date: 2026-12-06
- Deciders: mz ("Server honours restore", after the undo of a deleted repeat
  came back and went away again)
- Amends: [docs/SEPTENA_BACKEND.md](../SEPTENA_BACKEND.md) §6.4 ("a deleted
  row stays deleted"), [docs/RECENTLY_DELETED_SPEC.md](../RECENTLY_DELETED_SPEC.md)

## Context

A task delete waits in the outbox for `deleteGrace` (120 s), so an undo in
that window cancels it before the backend sees it. After the window the
backend has the delete, and §6.4 drops every later write to the row. So:

- An undo after 120 s showed the task, pushed it, got `dropped`, and the
  task went back to Recently Deleted. mz hit this on 2026-12-05 with two
  occurrences of a daily repeat (change log: `delete` at 23:37:44, two
  `dropped` writes at 23:38:48 and 23:38:50).
- Restore in Recently Deleted failed the same way on Apple and Android for
  every task deleted more than 120 s earlier.
- Web worked around it by creating a new task with a new id. The copy lost
  its repeat, checklist, references and conversation, and redo deleted the
  old row, not the copy.

§6.4 exists so that a late edit from an offline device does not bring a
deleted task back. A restore is not a late edit: the person asks for the
task back.

## Decision

1. **A task upsert may carry `restore: true`.** When the row is deleted, the
   backend revives it first: it clears `deletedAt` on the task, and on the
   conversation, checklist items, references and Do sessions that carry the
   same delete stamp. Then it applies the upsert's fields as usual. The
   change log records op `restore`. On a live row the flag changes nothing.
2. **People only.** An agent write with `restore: true` is refused with
   `human_only:restore`. Agents have no restore tool.
3. **Every other write to a deleted row stays dropped** (§6.4 unchanged for
   them).
4. **Attachments stay deleted.** The delete purged their bytes.
5. **Every client sends the restore on the same id.** Apple marks the full
   row it sends when the backend already has the delete; Android marks the
   upsert of `TaskMutator.restore`; web marks its restore upsert and no
   longer makes a copy. A queued restore is newer than any tombstone a pull
   carries, so a pull does not drop it. A live row for a task a device knew
   as deleted clears the local delete, so a restore on one device reaches
   every device.
6. **The 120 s hold stays.** It keeps the common undo off the network.

## Consequences

- Undo and Restore work for the whole time a task stays in Recently Deleted.
- A repeat comes back with its series fields, so the series keeps its slot.
- Clients older than this change still get `dropped` for a late restore,
  as before.
