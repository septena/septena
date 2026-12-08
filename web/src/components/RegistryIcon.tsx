import {
  AlignLeft,
  ArrowLeft,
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
  CirclePause,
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
  MoreHorizontal,
  Pencil,
  Reply,
  Search,
  Settings,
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
  List,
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
import { ICONS, SIGN_IN_MARKS } from "@/lib/generated/registries";

// The lucide icons that registry/icons.json names for smart lists, their groups,
// sign-in methods, task row chrome and context menu actions. Named imports keep the rest of lucide out of the bundle.
const LUCIDE: Record<string, LucideIcon> = {
  "align-left": AlignLeft,
  "arrow-left": ArrowLeft,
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
  "more-horizontal": MoreHorizontal,
  pencil: Pencil,
  "pause-circle": CirclePause,
  "play-circle": CirclePlay,
  reply: Reply,
  search: Search,
  settings: Settings,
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
  list: List,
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
 * A sign-in provider's own mark (icons.json `signInMarks`): Apple, Google or
 * Microsoft on the sign-in button and the Settings sign-in rows. `ink` layers
 * take the text color (black in light mode, white in dark); the others keep
 * the owner's colors.
 */
function SignInMark({ token, className }: { token: string; className?: string }) {
  const mark = SIGN_IN_MARKS[token];
  if (!mark) return null;
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {mark.layers.map((layer, i) => (
        <path key={i} fill={layer.fill === "ink" ? "currentColor" : layer.fill} d={layer.path} />
      ))}
    </svg>
  );
}

/** The icon of a registry/icons.json token, such as `list.review` or `task.added_by_agent`. */
export function RegistryIcon({ token, ...props }: { token: string } & LucideProps) {
  if (SIGN_IN_MARKS[token]) return <SignInMark token={token} className={props.className} />;
  const Icon = LUCIDE[REGISTRY_ICONS[token]?.lucide ?? ""] ?? Circle;
  return <Icon {...props} />;
}
