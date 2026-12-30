import { useCachedPromise } from "@raycast/utils";
import type { AreaItem, ProjectItem } from "@septena/client";
import { getSeptenaClient } from "../lib/client";

export interface ContainersState {
  projects: ProjectItem[];
  areas: AreaItem[];
  isLoading: boolean;
}

export function useContainers(): ContainersState {
  const { data, isLoading } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const [projectsRes, areasRes] = await Promise.all([
      client.listProjects({ status: "active", limit: 200 }),
      client.listAreas({ limit: 100 }),
    ]);
    return {
      projects: projectsRes.projects ?? [],
      areas: areasRes.areas ?? [],
    };
  }, []);

  return {
    projects: data?.projects ?? [],
    areas: data?.areas ?? [],
    isLoading,
  };
}
