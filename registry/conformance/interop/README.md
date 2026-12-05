# Client fixtures for the open task model

These VTODO files are **hand-written from the public documentation** of Tasks.org
(through CalDAV sync), Thunderbird and Apple Reminders. They are **not real
exports**. They show the shape each client writes: a subtask with
`RELATED-TO;RELTYPE=PARENT`, `X-APPLE-SORT-ORDER`, `VALARM`, `RRULE`,
`CATEGORIES`, a `TZID` zone with a `VTIMEZONE`, and `X-` properties of the
client. Real exports replace them later (#1343).

The Rust test `core/crates/septena-core/tests/interop.rs` reads every `.ics`
file here. For each file it checks that the core reads the first VTODO, that a
read and a write of it gives the same task again, and that the client's own
`X-` properties come back unchanged (rule `keep-unknown`).

The golden vectors are in `registry/conformance/interop.json`.
