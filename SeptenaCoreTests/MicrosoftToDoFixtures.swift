import Foundation
import Testing

// DOC-DERIVED fixtures. These JSON values follow the sample shapes in the
// Microsoft Graph v1.0 To Do reference (todoTaskList, todoTask, checklistItem,
// linkedResource, patternedRecurrence; learn.microsoft.com/en-us/graph/api/
// resources/todo-overview). Ids, titles and dates are invented. They are NOT
// a capture from a real account. Real-account fixtures replace them in #1355.
enum MicrosoftToDoFixtures {
  static let lists = #"""
  { "value": [
    { "@odata.type": "#microsoft.graph.todoTaskList", "id": "LIST_DEFAULT", "displayName": "Tasks",
      "isOwner": true, "isShared": false, "wellknownListName": "defaultList" },
    { "@odata.type": "#microsoft.graph.todoTaskList", "id": "LIST_HOME", "displayName": "Home",
      "isOwner": true, "isShared": true, "wellknownListName": "none" }
  ] }
  """#

  static let defaultListTasks = #"""
  { "value": [
    { "id": "T_PLAIN", "title": "Call the dentist", "status": "notStarted", "importance": "normal",
      "isReminderOn": false, "hasAttachments": false, "categories": [],
      "createdDateTime": "2026-11-01T08:01:51.1743795Z", "lastModifiedDateTime": "2026-11-01T08:01:51.1743795Z",
      "body": { "content": "", "contentType": "text" } }
  ] }
  """#

  static let homeTasks = #"""
  { "value": [
    { "id": "T_RICH", "title": "Pay rent", "status": "notStarted", "importance": "high",
      "isReminderOn": true, "hasAttachments": true,
      "categories": ["Money", "Monthly"],
      "createdDateTime": "2026-10-01T09:00:00.0000000Z", "lastModifiedDateTime": "2026-10-02T09:00:00.0000000Z",
      "body": { "content": "<html><body><p>Transfer to the landlord.</p><p>Use the &quot;rent&quot; reference &amp; date.</p></body></html>", "contentType": "html" },
      "startDateTime": { "dateTime": "2026-12-09T00:00:00.0000000", "timeZone": "UTC" },
      "dueDateTime": { "dateTime": "2026-12-10T00:00:00.0000000", "timeZone": "UTC" },
      "reminderDateTime": { "dateTime": "2026-12-10T08:30:00.0000000", "timeZone": "Europe/Amsterdam" },
      "recurrence": { "pattern": { "type": "absoluteMonthly", "interval": 1, "dayOfMonth": 10, "firstDayOfWeek": "sunday", "daysOfWeek": [] },
                      "range": { "type": "noEnd", "startDate": "2026-10-10" } },
      "checklistItems": [
        { "id": "S2", "displayName": "Send proof", "isChecked": true, "createdDateTime": "2026-10-01T09:02:00.0000000Z" },
        { "id": "S1", "displayName": "Open banking app", "isChecked": false, "createdDateTime": "2026-10-01T09:01:00.0000000Z" }
      ],
      "linkedResources": [
        { "id": "L1", "webUrl": "https://outlook.live.com/owa/?ItemID=abc", "applicationName": "Outlook", "displayName": "Rent notice", "externalId": "abc" },
        { "id": "L2", "webUrl": "ms-app://not-a-web-link", "applicationName": "Other", "displayName": "Odd link", "externalId": "x" }
      ] },
    { "id": "T_DONE", "title": "Fix the tap", "status": "completed", "importance": "low",
      "isReminderOn": false, "hasAttachments": false, "categories": [],
      "createdDateTime": "2026-09-01T09:00:00.0000000Z", "lastModifiedDateTime": "2026-09-05T09:00:00.0000000Z",
      "completedDateTime": { "dateTime": "2026-09-05T18:15:00.0000000", "timeZone": "UTC" },
      "recurrence": { "pattern": { "type": "daily", "interval": 1 }, "range": { "type": "noEnd" } },
      "body": { "content": "Done by the plumber", "contentType": "text" } },
    { "id": "T_WAIT", "title": "Water the plants", "status": "waitingOnOthers", "importance": "normal",
      "isReminderOn": false, "hasAttachments": false, "categories": [],
      "createdDateTime": "2026-11-02T09:00:00.0000000Z", "lastModifiedDateTime": "2026-11-02T09:00:00.0000000Z",
      "dueDateTime": { "dateTime": "2026-12-15T00:00:00.0000000", "timeZone": "UTC" },
      "recurrence": { "pattern": { "type": "relativeMonthly", "interval": 2, "daysOfWeek": ["friday"], "index": "last" },
                      "range": { "type": "endDate", "startDate": "2026-12-15", "endDate": "2027-12-15" } } },
    { "id": "T_ODD", "title": "Renew passport", "status": "inProgress", "importance": "normal",
      "isReminderOn": true, "hasAttachments": false, "categories": [],
      "createdDateTime": "2026-11-03T09:00:00.0000000Z", "lastModifiedDateTime": "2026-11-03T09:00:00.0000000Z",
      "reminderDateTime": { "dateTime": "2026-12-20T09:00:00.0000000", "timeZone": "W. Europe Standard Time" },
      "dueDateTime": { "dateTime": "2026-12-20T00:00:00.0000000", "timeZone": "UTC" },
      "recurrence": { "pattern": { "type": "relativeYearly", "interval": 1, "daysOfWeek": ["tuesday"], "month": 5, "index": "second" },
                      "range": { "type": "noEnd" } } }
  ] }
  """#

  /// A page that points at another page (`@odata.nextLink`).
  static let pagedLists = #"""
  { "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/todo/lists?$skip=10", "value": [ { "id": "A", "displayName": "A" } ] }
  """#

  /// The `value` rows of a Graph collection page.
  static func rows(_ json: String) throws -> [[String: Any]] {
    let page = try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    return page["value"] as? [[String: Any]] ?? []
  }

  static func dateTime(_ row: [String: Any], _ key: String) -> MicrosoftToDoDateTime? {
    guard let v = row[key] as? [String: String], let d = v["dateTime"], let z = v["timeZone"] else { return nil }
    return MicrosoftToDoDateTime(dateTime: d, timeZone: z)
  }

  /// `recurrence` read the way the adapter reads it.
  static func repeatRule(_ row: [String: Any]) -> MicrosoftToDoRepeat? {
    guard let rule = row["recurrence"] as? [String: Any], let pattern = rule["pattern"] as? [String: Any] else { return nil }
    let range = rule["range"] as? [String: Any]
    let due = dateTime(row, "dueDateTime")?.day ?? dateTime(row, "startDateTime")?.day
    return MicrosoftToDoRepeatReader.read(
      type: pattern["type"] as? String, interval: pattern["interval"] as? Int,
      daysOfWeek: pattern["daysOfWeek"] as? [String] ?? [], dayOfMonth: pattern["dayOfMonth"] as? Int,
      month: pattern["month"] as? Int, index: pattern["index"] as? String,
      rangeType: range?["type"] as? String, anchor: due)
  }
}
