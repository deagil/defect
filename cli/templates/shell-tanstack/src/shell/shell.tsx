import { useNavigate } from "@tanstack/react-router";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { type ReactNode, useState } from "react";
// defect:feature assistant
import { Assistant } from "@/assistant/panel";
// defect:end assistant
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Toaster } from "@/components/ui/toast";
import { useSignOut } from "./account-menu";
import { places } from "./app";
import { defineCommand, runCommand, useCommands, useQuestion } from "./commands";
import { Search } from "./search";
import { Sidebar, sidebar, type SidebarState, sidebarStates } from "./sidebar";
import { TabBar } from "./tab-bar";
import { type Theme, theme, themes } from "./theme";

const isOneOf = <T extends string>(values: readonly T[], value: string | undefined): value is T =>
  values.some((each) => each === value);

/** What is beside every page, after its own details. */
const BESIDE: ReactNode[] = [
  // defect:feature assistant
  <Assistant key="assistant" />,
  // defect:end assistant
];

/** The frame around every page of a signed-in person, and the commands that work on all of them. */
export function Shell({ children }: { children: ReactNode }) {
  const [searching, setSearching] = useState(false);
  const navigate = useNavigate();
  const signOut = useSignOut();

  useCommands([
    defineCommand({
      name: "ui.navigate",
      title: "Go to a page",
      label: { running: "Opening a page", done: "Opened a page" },
      description: "Opens one of the app's main pages.",
      fields: { to: { description: "The page's path", options: () => places.map((place) => place.to) } },
      run: async ({ to }) => {
        await navigate({ to });
      },
    }),
    defineCommand({
      name: "ui.search",
      title: "Search",
      label: { running: "Opening search", done: "Opened search" },
      description: "Opens search for the person, over pages and commands.",
      fields: {},
      run: () => setSearching(true),
    }),
    defineCommand({
      name: "ui.sidebar",
      title: "Fold or open the sidebar",
      label: { running: "Moving the sidebar", done: "Moved the sidebar" },
      description: "Folds the sidebar to icons, or opens it. Without a state, it switches.",
      fields: { state: { description: "How it should be", options: () => sidebarStates, optional: true } },
      run: ({ state }) => {
        const other: SidebarState = sidebar.get() === "open" ? "folded" : "open";
        sidebar.set(isOneOf(sidebarStates, state) ? state : other);
      },
    }),
    defineCommand({
      name: "ui.theme",
      title: "Switch between light and dark",
      label: { running: "Switching the theme", done: "Switched the theme" },
      description: "Makes the app light or dark, or as the person's computer is. Without a theme, it switches.",
      fields: { theme: { description: "The theme", options: () => themes, optional: true } },
      run: ({ theme: chosen }) => {
        const other: Theme = document.documentElement.classList.contains("dark") ? "light" : "dark";
        theme.set(isOneOf(themes, chosen) ? chosen : other);
      },
    }),
    defineCommand({
      name: "account.signOut",
      title: "Sign out",
      label: { running: "Signing out", done: "Signed out" },
      description: "Signs the person out on this device.",
      fields: {},
      confirm: "Sign you out of this device?",
      run: signOut,
    }),
    ...(import.meta.env.DEV
      ? [
          defineCommand({
            name: "dev.gallery",
            title: "Open the component gallery",
            label: { running: "Opening the gallery", done: "Opened the gallery" },
            description: "Opens the page with every component, where the theme can be tuned. In development only.",
            fields: {},
            run: async () => {
              await navigate({ to: "/dev/gallery" });
            },
          }),
        ]
      : []),
  ]);
  useShortcut("mod+k", () => void runCommand("ui.search"));
  useShortcut("mod+b", () => void runCommand("ui.sidebar"));

  return (
    <div className="flex min-h-dvh">
      <a
        href="#content"
        className="sr-only z-50 rounded-lg bg-background px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to the page
      </a>
      <Sidebar />
      {children}
      {BESIDE}
      <TabBar />
      <Search open={searching} onOpenChange={setSearching} />
      <AgentQuestion />
      <Toaster className="bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:right-[calc(1rem+var(--beside,0px))] sm:bottom-4" />
    </div>
  );
}

/** Asks before an agent does something that says it needs a person's yes. */
function AgentQuestion() {
  const question = useQuestion();
  return (
    <AlertDialog
      open={question !== undefined}
      onOpenChange={(open) => {
        if (!open) question?.answer(false);
      }}
    >
      <AlertDialogContent data-agent-hidden>
        <AlertDialogHeader>
          <AlertDialogTitle>Allow this?</AlertDialogTitle>
          <AlertDialogDescription>An agent in this browser asks: {question?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Don’t allow</AlertDialogCancel>
          <AlertDialogAction onClick={() => question?.answer(true)}>Allow</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
