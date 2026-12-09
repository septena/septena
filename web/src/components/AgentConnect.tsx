// Connect your agent, shared by the first-run connect step and Settings ▸ Agents
// (FIRST_RUN_JOURNEY_SPEC §4.1 B1, §4.2; #1259). Both read the registry:
// `firstRun.connectAgent.directories` gives one "Connect <name>" button per agent
// whose own directory lists Septena, and the connect step's `choices` give Other
// agents. A choice whose id is a listed directory shows as the button only, so
// no agent appears twice.

import { AGENT_LOGOS, FIRST_RUN } from "@/lib/generated/registries";

// The generated registry is `as const`, so a list where no entry is listed
// would narrow to never. The row shape is written out to keep both states typed.
type Directory = { id: string; name: string; logo: string; url: string | null; listed: boolean };
type ListedDirectory = Directory & { url: string };

/** The agent directories that list Septena now, in registry order. */
export const LISTED_DIRECTORIES: readonly ListedDirectory[] = (FIRST_RUN.connectAgent.directories as readonly Directory[]).filter(
  (dir): dir is ListedDirectory => dir.listed && typeof dir.url === "string",
);

const LISTED_IDS = new Set<string>(LISTED_DIRECTORIES.map((dir) => dir.id));

type ConnectStep = Extract<(typeof FIRST_RUN.steps)[number], { kind: "connectAgent" }>;
const CONNECT_STEP = FIRST_RUN.steps.find((s): s is ConnectStep => s.kind === "connectAgent");

/** The two-line explainer above the Connect buttons: the connect step's body. */
export const CONNECT_EXPLAINER: string = CONNECT_STEP?.body ?? "";

/** Other agents: every connect choice that is not a listed directory. */
export const OTHER_AGENT_CHOICES = (CONNECT_STEP?.choices ?? []).filter((choice) => !LISTED_IDS.has(choice.id));

/** The text a choice's Copy button puts on the clipboard. */
export function choiceCopyValue(choice: (typeof OTHER_AGENT_CHOICES)[number]): string {
  return "value" in choice && typeof choice.value === "string" ? choice.value : FIRST_RUN.connectorUrl;
}

function directoryMark(dir: ListedDirectory) {
  return AGENT_LOGOS.logos.find((logo) => logo.id === dir.logo) ?? AGENT_LOGOS.fallback;
}

/** One full-width "Connect <name>" button that opens the agent's own directory page. */
export function DirectoryButton({
  dir,
  label,
  onOpen,
}: {
  dir: ListedDirectory;
  label: string;
  onOpen?: () => void;
}) {
  const mark = directoryMark(dir);
  return (
    <a
      href={dir.url}
      target="_blank"
      rel="noreferrer"
      onClick={onOpen}
      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold"
      style={{ color: "var(--accent-check)" }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
        <path d={mark.path} fill="currentColor" fillRule="evenodd" />
      </svg>
      {label}
    </a>
  );
}
