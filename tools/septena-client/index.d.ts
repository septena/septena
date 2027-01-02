export const DEFAULT_BASE_URL: string;

export type TaskView =
  | "today"
  | "inbox"
  | "review"
  | "upcoming"
  | "anytime"
  | "completed"
  | "faded";

export const VIEWS: readonly TaskView[];

export interface SeptenaErrorDetails {
  code?: string;
  hint?: string;
  retryable?: boolean;
  status?: number;
}

export class SeptenaError extends Error {
  code: string | null;
  hint: string | null;
  retryable: boolean;
  status: number | null;
  constructor(message: string, details?: SeptenaErrorDetails);
}

export interface TaskRefInput {
  key: string;
  role?: "about" | "from" | "blocked_by" | "follow_up";
  snapshot?: {
    title?: string;
    subtitle?: string;
    date?: string;
    url?: string;
    rawId?: string;
    account?: string;
  };
}

export interface TaskItem {
  id: string;
  title: string;
  notes?: string | null;
  status?: "open" | "completed" | "cancelled";
  today?: boolean;
  inbox?: boolean;
  starred?: boolean;
  scheduled?: string | null;
  deadline?: string | null;
  project?: string | null;
  projectTitle?: string | null;
  area?: string | null;
  areaTitle?: string | null;
  endState?: string | null;
  endStateNote?: string | null;
  daysOnToday?: number;
  tags?: string[];
  [key: string]: unknown;
}

export interface TaskListResponse {
  tasks: TaskItem[];
  total?: number;
  truncated?: boolean;
  [key: string]: unknown;
}

export interface ProjectItem {
  id: string;
  title: string;
  area?: string | null;
  status?: string;
  [key: string]: unknown;
}

export interface AreaItem {
  id: string;
  title: string;
  emoji?: string | null;
  [key: string]: unknown;
}

export interface CreateTaskInput {
  title: string;
  notes?: string;
  today?: boolean;
  scheduled?: string;
  deadline?: string;
  project?: string;
  area?: string;
  origin?: "user_request" | "agent_suggestion";
  refs?: TaskRefInput[];
  allow_duplicate?: boolean;
  [key: string]: unknown;
}

export interface UpdateTaskPatch {
  title?: string;
  notes?: string | null;
  today?: boolean;
  scheduled?: string | null;
  deadline?: string | null;
  project?: string | null;
  area?: string | null;
  starred?: boolean;
  status?: "open" | "cancelled";
  [key: string]: unknown;
}

export interface ClientOptions {
  key: string | (() => string | null | undefined);
  baseUrl?: string;
  userAgent?: string;
  fetch?: typeof globalThis.fetch;
}

export interface SeptenaClient {
  call<T = unknown>(tool: string, args?: Record<string, unknown>): Promise<T>;
  list(view?: TaskView, opts?: { limit?: number; tag?: string | string[] }): Promise<TaskListResponse>;
  search(
    query: string,
    opts?: { status?: "open" | "completed" | "all"; area?: string; project?: string; limit?: number },
  ): Promise<TaskListResponse>;
  create(task: CreateTaskInput): Promise<{ id?: string; placement?: string; [key: string]: unknown }>;
  complete(id: string, opts?: Record<string, unknown>): Promise<{ id?: string; alreadyComplete?: boolean; [key: string]: unknown }>;
  update(id: string, patch: UpdateTaskPatch): Promise<Record<string, unknown>>;
  moveToToday(id: string, opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  defer(id: string, until: string, opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  listProjects(opts?: { status?: "active" | "done" | "cancelled" | "all"; limit?: number }): Promise<{ projects: ProjectItem[] }>;
  listAreas(opts?: { limit?: number }): Promise<{ areas: AreaItem[] }>;
  setEndState(id: string, endState: string, note?: string): Promise<Record<string, unknown>>;
  appendTurn(id: string, turn: { role: "user" | "provider"; step: string; note?: string; [key: string]: unknown }): Promise<Record<string, unknown>>;
}

export function parseRpc(text: string): unknown;
export function taskUrl(id: unknown): string | null;
export function createClient(options: ClientOptions): SeptenaClient;
