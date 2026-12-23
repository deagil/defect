import {
  ArrowRightIcon,
  BellIcon,
  BookOpenIcon,
  CalendarIcon,
  ChartColumnIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  CreditCardIcon,
  FileTextIcon,
  FolderIcon,
  type LucideIcon,
  MessageCircleIcon,
  SearchIcon,
  ShieldIcon,
  UserIcon,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** The smallest parts, close together. */
export function Controls() {
  return (
    <Card>
      <CardContent className="grid gap-5">
        <div className="flex flex-wrap gap-2">
          <Button>
            Button
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
        </div>
        <InputGroup>
          <InputGroupInput aria-label="Name" placeholder="Name" />
          <InputGroupAddon align="inline-end">
            <SearchIcon />
          </InputGroupAddon>
        </InputGroup>
        <Textarea aria-label="Message" placeholder="Message" />
        <Slider aria-label="Amount" defaultValue={[60]} />
        <div className="flex flex-wrap items-center gap-3">
          <Badge>Badge</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <RadioGroup defaultValue="one" aria-label="Choice" className="ml-auto flex w-auto">
            <RadioGroupItem value="one" aria-label="One" />
            <RadioGroupItem value="two" aria-label="Two" />
          </RadioGroup>
          <Checkbox defaultChecked aria-label="Checkbox" />
          <Switch defaultChecked aria-label="Switch" />
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <AlertDialog>
            <AlertDialogTrigger render={<Button variant="outline" />}>Alert dialog</AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Publish the changes?</AlertDialogTitle>
                <AlertDialogDescription>Everyone with the link sees them at once.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Not yet</AlertDialogCancel>
                <AlertDialogAction>Publish</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <DropdownMenu>
            <ButtonGroup>
              <Button variant="outline">Button group</Button>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More" />}>
                <ChevronDownIcon />
              </DropdownMenuTrigger>
            </ButtonGroup>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem>Duplicate</DropdownMenuItem>
              <DropdownMenuItem>Share</DropdownMenuItem>
              <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardContent>
    </Card>
  );
}

type Place = { label: string; icon: LucideIcon; open?: true };

const lists: { title: string; places: Place[] }[] = [
  {
    title: "Work",
    places: [
      { label: "Projects", icon: FolderIcon, open: true },
      { label: "Reports", icon: ChartColumnIcon },
      { label: "Documents", icon: FileTextIcon },
      { label: "Calendar", icon: CalendarIcon },
    ],
  },
  {
    title: "Account",
    places: [
      { label: "Profile", icon: UserIcon },
      { label: "Billing", icon: CreditCardIcon },
      { label: "Alerts", icon: BellIcon },
      { label: "Security", icon: ShieldIcon },
    ],
  },
  {
    title: "Support",
    places: [
      { label: "Help", icon: CircleHelpIcon },
      { label: "Docs", icon: BookOpenIcon },
      { label: "Contact us", icon: MessageCircleIcon },
    ],
  },
];

/** Navigation, in the sidebar's colours. */
export function Places() {
  return (
    <div className="grid grid-cols-2 gap-4">
      {lists.map(({ title, places }) => (
        <Card key={title} size="sm" className="bg-sidebar text-sidebar-foreground last:col-span-2">
          <CardHeader>
            <CardTitle className="text-xs font-normal opacity-70">{title}</CardTitle>
          </CardHeader>
          <CardContent className="-mt-2 grid gap-0.5 px-2">
            {places.map(({ label, icon: Icon, open }) => (
              <button
                key={label}
                type="button"
                className={cn(
                  "flex h-8 items-center gap-2 rounded-lg px-2 text-left hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  open && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
