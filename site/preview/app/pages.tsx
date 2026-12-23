import { PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import Wall from "@/gallery/wall";
import { Activity, Messages } from "@/gallery/wall/lists";
import { Goals, Revenue, Usage } from "@/gallery/wall/numbers";
import { TextField, textOf } from "@/shell/form";
import { Inspector, Page } from "@/shell/page";
import { DialogActions, ResponsiveDialog } from "@/shell/responsive-dialog";

/** Pages of made-up data, built as an app would build them. The gallery's own examples fill the rest. */

type Project = { name: string; owner: string; status: keyof typeof looks; due: string; done: number };
const looks = { Active: "default", Late: "destructive", Draft: "outline", Done: "secondary" } as const;
const started: Project[] = [
  { name: "Spring launch", owner: "Grace Hopper", status: "Late", due: "3 January", done: 62 },
  { name: "2027 prices", owner: "Alan Turing", status: "Late", due: "18 December", done: 80 },
  { name: "Website", owner: "Ada Lovelace", status: "Active", due: "12 January", done: 45 },
  { name: "Customer survey", owner: "Mary Jackson", status: "Active", due: "20 January", done: 20 },
  { name: "Trade fair", owner: "Grace Hopper", status: "Active", due: "2 February", done: 10 },
  { name: "Handbook", owner: "Katherine Johnson", status: "Draft", due: "None", done: 5 },
  { name: "Annual report", owner: "Ada Lovelace", status: "Done", due: "1 December", done: 100 },
];

export function Home() {
  return (
    <Page description="Welcome, Ada Lovelace.">
      <div className="@container grid gap-4">
        <div className="grid items-start gap-4 @2xl:grid-cols-2">
          <Revenue />
          <Goals />
          <Activity />
          <Usage />
        </div>
        <Messages />
      </div>
    </Page>
  );
}

export function Components() {
  return (
    <Page description="The parts every page is made of.">
      <div className="@container">
        <Wall />
      </div>
    </Page>
  );
}

export function Projects() {
  const [projects, setProjects] = useState(started);
  const [status, setStatus] = useState("all");
  const [text, setText] = useState("");
  const [making, setMaking] = useState(false);
  const [project, setProject] = useState<string>();
  const selected = projects.find(({ name }) => name === project);
  const shown = projects.filter(
    (each) =>
      (status === "all" || each.status.toLowerCase() === status) &&
      each.name.toLowerCase().includes(text.toLowerCase()),
  );
  return (
    <Page
      description="Everything your team works on."
      actions={
        <Button data-spot="new" onClick={() => setMaking(true)}>
          <PlusIcon data-icon="inline-start" />
          New project
        </Button>
      }
      inspector={
        <Inspector open={selected !== undefined} onClose={() => setProject(undefined)} title={selected?.name ?? ""}>
          {selected && (
            <div className="grid gap-5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{selected.owner}</span>
                <Badge variant={looks[selected.status]}>{selected.status}</Badge>
              </div>
              <div className="grid gap-2">
                <span className="tabular-nums">{selected.done}% done</span>
                <Progress value={selected.done} aria-label="Done" />
              </div>
              <TextField name="due" label="Due" defaultValue={selected.due} />
              <Button variant="outline" className="justify-self-start" onClick={() => toast.success("Saved")}>
                Save
              </Button>
            </div>
          )}
        </Inspector>
      }
    >
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs value={status} onValueChange={(value: unknown) => setStatus(String(value))}>
            <TabsList data-spot="status">
              {["all", "late", "active", "done"].map((each) => (
                <TabsTrigger key={each} value={each} className="capitalize">
                  {each}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <InputGroup className="w-full sm:w-56">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Find a project"
              placeholder="Find a project"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </InputGroup>
        </div>
        <Table data-spot="projects">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="max-sm:hidden">Owner</TableHead>
              <TableHead>Due</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((each) => (
              <TableRow key={each.name} data-state={each.name === project ? "selected" : undefined}>
                <TableCell className="font-medium">
                  <button
                    type="button"
                    className="py-1 text-left hover:underline"
                    onClick={() => setProject(each.name)}
                  >
                    {each.name}
                  </button>
                </TableCell>
                <TableCell>
                  <Badge variant={looks[each.status]}>{each.status}</Badge>
                </TableCell>
                <TableCell className="max-sm:hidden">{each.owner}</TableCell>
                <TableCell className="text-muted-foreground">{each.due}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="text-sm text-muted-foreground">No project fits.</p>}
      </div>
      <ResponsiveDialog
        open={making}
        onOpenChange={setMaking}
        title="New project"
        description="You can change all of this later."
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const name = textOf(form, "name");
            setProjects([{ name, owner: textOf(form, "owner"), status: "Draft", due: "None", done: 0 }, ...projects]);
            setMaking(false);
            toast.success(`${name} is made`);
          }}
        >
          <TextField name="name" label="Name" required />
          <Field>
            <FieldLabel htmlFor="owner">Owner</FieldLabel>
            <NativeSelect id="owner" name="owner" className="w-full">
              {["Ada Lovelace", "Grace Hopper", "Alan Turing"].map((name) => (
                <NativeSelectOption key={name}>{name}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <DialogActions>
            <Button type="button" variant="outline" onClick={() => setMaking(false)}>
              Cancel
            </Button>
            <Button type="submit">Make it</Button>
          </DialogActions>
        </form>
      </ResponsiveDialog>
    </Page>
  );
}
