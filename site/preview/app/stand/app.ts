import { FolderIcon, HouseIcon, LayoutGridIcon, type LucideIcon, SettingsIcon, UsersIcon } from "lucide-react";

/** In place of the app's own list of places, with the pages of the preview. */
export const appName = "Acme";
export type Place = { to: string; label: string };
export type PrimaryPlace = Place & { icon: LucideIcon; children?: Place[] };
export const navigation: PrimaryPlace[] = [
  { to: "/", label: "Home", icon: HouseIcon },
  { to: "/projects", label: "Projects", icon: FolderIcon },
  { to: "/components", label: "Components", icon: LayoutGridIcon },
  { to: "/members", label: "Members", icon: UsersIcon },
  {
    to: "/settings",
    label: "Settings",
    icon: SettingsIcon,
    children: [
      { to: "/settings/account", label: "Account" },
      { to: "/settings/commands", label: "Commands" },
    ],
  },
];
export const places: Place[] = navigation.flatMap((place) => [place, ...(place.children ?? [])]);
