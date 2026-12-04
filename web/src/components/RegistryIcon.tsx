import {
  AlignLeft,
  ArrowRight,
  ArrowUpDown,
  BadgeCheck,
  Bell,
  Bot,
  Calendar,
  Check,
  Circle,
  CircleCheck,
  CircleCheckBig,
  CircleDashed,
  CircleEllipsis,
  CirclePlay,
  CircleStop,
  CircleX,
  Clock,
  Copy,
  CopyPlus,
  Eye,
  FolderInput,
  Info,
  Link,
  Maximize2,
  Pencil,
  Reply,
  RotateCcw,
  Share,
  Smile,
  SunDim,
  Tag,
  Wind,
  Hourglass,
  History,
  Infinity as InfinityIcon,
  Flag,
  Folder,
  Inbox,
  Layers,
  ListChecks,
  Mail,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareText,
  MessagesSquare,
  MonitorSmartphone,
  Paperclip,
  Plus,
  Repeat,
  SquareArrowOutUpRight,
  Star,
  Sun,
  Trash2,
  Undo2,
  User,
  UserPlus,
  Users,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
import { ICONS } from "@/lib/generated/registries";

// The lucide icons that registry/icons.json names for smart lists, their groups,
// sign-in methods, task row chrome and context menu actions. Named imports keep the rest of lucide out of the bundle.
const LUCIDE: Record<string, LucideIcon> = {
  "align-left": AlignLeft,
  "arrow-right": ArrowRight,
  "arrow-up-down": ArrowUpDown,
  "badge-check": BadgeCheck,
  bell: Bell,
  bot: Bot,
  calendar: Calendar,
  check: Check,
  "check-circle-2": CircleCheckBig,
  "circle-check": CircleCheck,
  "circle-dashed": CircleDashed,
  "circle-ellipsis": CircleEllipsis,
  "circle-stop": CircleStop,
  clock: Clock,
  copy: Copy,
  "copy-plus": CopyPlus,
  eye: Eye,
  "folder-input": FolderInput,
  info: Info,
  link: Link,
  "maximize-2": Maximize2,
  pencil: Pencil,
  "play-circle": CirclePlay,
  reply: Reply,
  "rotate-ccw": RotateCcw,
  share: Share,
  smile: Smile,
  "sun-dim": SunDim,
  tag: Tag,
  wind: Wind,
  "x-circle": CircleX,
  hourglass: Hourglass,
  history: History,
  infinity: InfinityIcon,
  flag: Flag,
  folder: Folder,
  inbox: Inbox,
  layers: Layers,
  "list-checks": ListChecks,
  mail: Mail,
  "message-circle-question": MessageCircleQuestion,
  "message-square": MessageSquare,
  "message-square-text": MessageSquareText,
  "messages-square": MessagesSquare,
  "monitor-smartphone": MonitorSmartphone,
  paperclip: Paperclip,
  plus: Plus,
  repeat: Repeat,
  "square-arrow-out-up-right": SquareArrowOutUpRight,
  star: Star,
  sun: Sun,
  "trash-2": Trash2,
  "undo-2": Undo2,
  user: User,
  "user-plus": UserPlus,
  users: Users,
};

const REGISTRY_ICONS: Record<string, { lucide: string } | undefined> = ICONS;

/**
 * Google's own "G" mark. Google's sign-in branding rules ask for it on a
 * "Continue with Google" button (registry/sign-in.json `notes`); the registry
 * icon stays the fallback glyph on other surfaces.
 */
function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** The icon of a registry/icons.json token, such as `list.review` or `task.added_by_agent`. */
export function RegistryIcon({ token, ...props }: { token: string } & LucideProps) {
  if (token === "auth.google") return <GoogleMark className={props.className} />;
  const Icon = LUCIDE[REGISTRY_ICONS[token]?.lucide ?? ""] ?? Circle;
  return <Icon {...props} />;
}
