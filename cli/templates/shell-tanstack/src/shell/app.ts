import type { LinkProps } from "@tanstack/react-router";
import { HouseIcon, type LucideIcon, SettingsIcon } from "lucide-react";
// defect:multi-tenant
import { UsersIcon } from "lucide-react";
// defect:end multi-tenant

/** The app's name, as people read it. */
export const appName = "defect-app";

export type Place = { to: NonNullable<LinkProps["to"]>; label: string };
export type PrimaryPlace = Place & {
  icon: LucideIcon;
  /** Pages below this one. The sidebar lists them while the person is in this part of the app. */
  children?: Place[];
};

/**
 * The app's main places, in order. The sidebar, the phone's tab bar, search and the `ui.navigate`
 * command all come from this list. A phone shows up to five as tabs, or the first four and a More tab.
 */
export const navigation: PrimaryPlace[] = [
  { to: "/", label: "Home", icon: HouseIcon },
  // defect:multi-tenant
  { to: "/members", label: "Members", icon: UsersIcon },
  // defect:end multi-tenant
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

/** Every place, with those below a main one after it. */
export const places: Place[] = navigation.flatMap((place) => [place, ...(place.children ?? [])]);
