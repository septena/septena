import { getPreferenceValues, showToast, Toast } from "@raycast/api";
import {
  createClient,
  DEFAULT_BASE_URL,
  SeptenaError,
  type SeptenaClient,
} from "@septena/client";

export interface SeptenaPreferences {
  agentKey: string;
  apiUrl?: string;
}

export function getSeptenaClient(): SeptenaClient {
  const prefs = getPreferenceValues<SeptenaPreferences>();
  return createClient({
    key: prefs.agentKey,
    baseUrl: prefs.apiUrl?.trim() || DEFAULT_BASE_URL,
    userAgent: "septena-raycast/0.1.0",
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof SeptenaError) {
    return error.hint ? `${error.message} ${error.hint}` : error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export async function showServerError(
  title: string,
  error: unknown,
): Promise<void> {
  await showToast({
    style: Toast.Style.Failure,
    title,
    message: errorMessage(error),
  });
}
