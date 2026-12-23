import { Link } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { type Installed, installed } from "./installed";

/** Every component in src/components/ui, each with its first example. */
export default function Inventory() {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const found = installed.filter(({ title, parts }) =>
    [title, ...parts].some((each) => each.toLowerCase().includes(wanted)),
  );
  return (
    <div className="mx-auto grid max-w-7xl gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Components</h1>
          <p className="text-sm text-muted-foreground">
            The {installed.length} in src/components/ui. Open one for all its states.
          </p>
        </div>
        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Find a component"
            placeholder="Find a component"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>
      {found.length === 0 && <p className="text-sm text-muted-foreground">No component has that name.</p>}
      <ul className="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        {found.map((each) => (
          <Entry key={each.name} component={each} />
        ))}
      </ul>
    </div>
  );
}

function Entry({ component: { name, title, examples } }: { component: Installed }) {
  const Preview = examples[0]?.Preview;
  return (
    <li className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border transition-colors focus-within:border-ring hover:border-ring">
      {/* Only to look at: the whole card is the link. */}
      <div inert className="flex h-56 items-center justify-center overflow-hidden p-6">
        {Preview ? <Preview /> : <p className="text-sm text-muted-foreground">No examples yet</p>}
      </div>
      <div className="mt-auto flex items-center justify-between gap-4 border-t bg-background px-4 py-3 text-sm">
        <Link
          to="/dev/gallery/components/$name"
          params={{ name }}
          className="font-medium outline-none after:absolute after:inset-0"
        >
          {title}
        </Link>
        <span className="text-muted-foreground">
          {examples.length === 1 ? "1 example" : `${examples.length} examples`}
        </span>
      </div>
    </li>
  );
}
