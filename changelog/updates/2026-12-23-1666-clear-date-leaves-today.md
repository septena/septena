---
id: 2026-12-23-1666-clear-date-leaves-today
date: 2026-12-23
kind: fixed
platforms: [ios, ipad, mac, android, web, windows, linux]
refs: [septena#1666]
version: 0.9.7
---

**Clearing a task's date takes it off Today, even when it was there because of its deadline.** A deadline that is due or overdue goes with the date, and Undo brings it back. A later deadline stays. Dates imported from Apple Reminders now set the day you plan to do the task instead of a deadline.
