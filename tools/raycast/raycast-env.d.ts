/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Agent Key - Create an agent key in Septena: Settings > Agents > New Agent Key. */
  "agentKey": string,
  /** API URL - Septena API base URL (default: https://api.septena.app). */
  "apiUrl": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `add-task` command */
  export type AddTask = ExtensionPreferences & {}
  /** Preferences accessible in the `today` command */
  export type Today = ExtensionPreferences & {}
  /** Preferences accessible in the `inbox` command */
  export type Inbox = ExtensionPreferences & {}
  /** Preferences accessible in the `upcoming` command */
  export type Upcoming = ExtensionPreferences & {}
  /** Preferences accessible in the `review` command */
  export type Review = ExtensionPreferences & {}
  /** Preferences accessible in the `search-tasks` command */
  export type SearchTasks = ExtensionPreferences & {}
  /** Preferences accessible in the `menu-bar` command */
  export type MenuBar = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `add-task` command */
  export type AddTask = {
  /** Task title (optional) */
  "title": string
}
  /** Arguments passed to the `today` command */
  export type Today = {}
  /** Arguments passed to the `inbox` command */
  export type Inbox = {}
  /** Arguments passed to the `upcoming` command */
  export type Upcoming = {}
  /** Arguments passed to the `review` command */
  export type Review = {}
  /** Arguments passed to the `search-tasks` command */
  export type SearchTasks = {}
  /** Arguments passed to the `menu-bar` command */
  export type MenuBar = {}
}

