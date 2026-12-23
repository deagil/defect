import { createFileRoute } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type Command, runCommand, useCommandList, useRuns } from "@/shell/commands";
import { TextField, textOf } from "@/shell/form";
import { Inspector, Page } from "@/shell/page";

export const Route = createFileRoute("/_app/settings/commands")({
  component: Commands,
  staticData: { title: "Commands" },
  validateSearch: (search): { command?: string } =>
    typeof search.command === "string" ? { command: search.command } : {},
});

const time = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

function Commands() {
  const commands = useCommandList();
  const runs = useRuns();
  const navigate = Route.useNavigate();
  const { command: name } = Route.useSearch();
  const selected = commands.find((command) => command.name === name);
  return (
    <Page
      description="What this app can be told to do, by you or by an agent, and what has been done since you opened it."
      inspector={
        <Inspector
          open={selected !== undefined}
          onClose={() => void navigate({ search: {} })}
          title={selected?.title ?? ""}
        >
          {selected && <Details key={selected.name} command={selected} />}
        </Inspector>
      }
    >
      <ul className="divide-y rounded-xl border">
        {commands.map((command) => (
          <li key={command.name}>
            <button
              type="button"
              aria-pressed={command.name === name}
              className="flex w-full items-center justify-between gap-4 px-4 py-2.5 text-left text-sm hover:bg-muted/50 aria-pressed:bg-muted"
              onClick={() => void navigate({ search: { command: command.name } })}
            >
              <span className="truncate">{command.title}</span>
              <code className="shrink-0 text-xs text-muted-foreground">{command.name}</code>
            </button>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 mb-3 text-sm font-medium">What has run</h2>
      {runs.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
      <ol className="grid gap-2">
        {runs.map((run) => (
          <li key={run.id} className="flex flex-wrap items-center gap-x-3 text-sm">
            <time className="text-muted-foreground tabular-nums" dateTime={run.at.toISOString()}>
              {time.format(run.at)}
            </time>
            <code className="text-xs">{run.name}</code>
            {run.by === "agent" && <Badge variant="secondary">Agent</Badge>}
            {run.problem !== undefined && <span className="text-destructive">{run.problem}</span>}
          </li>
        ))}
      </ol>
    </Page>
  );
}

/** Runs the command with values typed in, as an agent would give them. */
function Details({ command }: { command: Command }) {
  const fields = Object.entries(command.fields);
  const run = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = fields.map(([key]) => [key, textOf(form, key)]).filter(([, value]) => value !== "");
    void runCommand(command.name, Object.fromEntries(values));
  };
  return (
    <form className="grid gap-4 text-sm" onSubmit={run}>
      <p className="text-muted-foreground">{command.description}</p>
      {command.confirm !== undefined && <p>Agents have to ask you before they run it.</p>}
      {fields.map(([key, field]) => {
        const options = field.options?.() ?? [];
        return (
          <TextField
            key={key}
            name={key}
            label={key}
            required={!field.optional}
            hint={options.length > 0 ? `${field.description}: ${options.join(", ")}` : field.description}
          />
        );
      })}
      <Button type="submit" className="justify-self-start">
        Run
      </Button>
    </form>
  );
}
