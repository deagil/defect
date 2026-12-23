import { MoreHorizontalIcon, PlusIcon, SearchIcon } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Section, TextField } from "@/shell/form";

const projects = [
  { name: "Website", owner: "AL", status: "Active", due: "12 January", files: 48 },
  { name: "Spring launch", owner: "GH", status: "Late", due: "3 January", files: 126 },
  { name: "Handbook", owner: "KJ", status: "Draft", due: "None", files: 9 },
  { name: "Annual report", owner: "AL", status: "Done", due: "1 December", files: 31 },
] as const;

const looks = { Active: "default", Late: "destructive", Draft: "outline", Done: "secondary" } as const;

function Heading({ title, description }: { title: string; description: string }) {
  return (
    <div className="grid gap-1">
      <h3 className="font-heading text-2xl font-semibold tracking-tight">{title}</h3>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

export function ListPage() {
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Heading title="Projects" description="Everything your team works on." />
        <Button>
          <PlusIcon data-icon="inline-start" />
          New project
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs defaultValue="all">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="active">Active</TabsTrigger>
            <TabsTrigger value="done">Done</TabsTrigger>
          </TabsList>
        </Tabs>
        <InputGroup className="w-full sm:w-56">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput aria-label="Find a project" placeholder="Find a project" />
        </InputGroup>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Owner</TableHead>
            <TableHead>Due</TableHead>
            <TableHead className="text-right">Files</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map(({ name, owner, status, due, files }) => (
            <TableRow key={name}>
              <TableCell className="font-medium">{name}</TableCell>
              <TableCell>
                <Badge variant={looks[status]}>{status}</Badge>
              </TableCell>
              <TableCell>
                <Avatar size="sm">
                  <AvatarFallback>{owner}</AvatarFallback>
                </Avatar>
              </TableCell>
              <TableCell className="text-muted-foreground">{due}</TableCell>
              <TableCell className="text-right tabular-nums">{files}</TableCell>
              <TableCell className="text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${name}`} />}
                  >
                    <MoreHorizontalIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem>Rename</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>4 of 38</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled>
            Previous
          </Button>
          <Button size="sm" variant="outline">
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  return (
    <div className="grid gap-6">
      <Heading title="Account" description="Your name, your password and your data." />
      <div>
        <Section title="Profile" description="As others in your team see you.">
          <div className="grid gap-4">
            <TextField name="name" label="Name" defaultValue="Ada Lovelace" />
            <TextField
              name="email"
              type="email"
              label="Email"
              defaultValue="ada@example.com"
              hint="We never share it."
            />
            <Button className="justify-self-start">Save</Button>
          </div>
        </Section>
        <Section title="Password" description="At least eight characters.">
          <div className="grid gap-4">
            <TextField name="password" type="password" label="New password" autoComplete="off" />
            <Button variant="outline" className="justify-self-start">
              Change it
            </Button>
          </div>
        </Section>
        <Section title="Delete your account" description="Your projects stay with your team.">
          <Button variant="destructive">Delete my account</Button>
        </Section>
      </div>
    </div>
  );
}
