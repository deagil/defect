import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowUpRightIcon } from "lucide-react";
import { type Example, type Installed, installed } from "./installed";

/** One component: what it is made of, and an example of each of its states with the code for it. */
export default function Detail() {
  const { name } = useParams({ from: "/dev/gallery/components/$name" });
  const component = installed.find((each) => each.name === name);
  return (
    <div className="mx-auto flex max-w-7xl gap-10">
      <nav aria-label="Components" className="sticky top-18 hidden h-[calc(100dvh-6rem)] w-44 shrink-0 @4xl:block">
        <ul className="no-scrollbar h-full overflow-y-auto text-sm">
          {installed.map((each) => (
            <li key={each.name}>
              <Link
                to="/dev/gallery/components/$name"
                params={{ name: each.name }}
                className="flex h-8 items-center rounded-lg px-2 text-muted-foreground hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              >
                {each.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="grid min-w-0 flex-1 content-start gap-8">
        <Link
          to="/dev/gallery/components"
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground @4xl:hidden"
        >
          <ArrowLeftIcon className="size-4" />
          All components
        </Link>
        {component ? (
          // A new one starts from the first state of its examples.
          <Component key={name} component={component} />
        ) : (
          <p className="text-sm text-muted-foreground">There is no {name} in src/components/ui.</p>
        )}
      </div>
    </div>
  );
}

function Component({ component: { name, title, about, parts, source, examples } }: { component: Installed }) {
  return (
    <>
      <header className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{title}</h1>
        {about && <p className="max-w-prose text-muted-foreground">{about}</p>}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <code className="text-muted-foreground">src/components/ui/{name}.tsx</code>
          <a
            href={`https://ui.shadcn.com/docs/components/base/${name}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-0.5 underline-offset-4 hover:underline"
          >
            shadcn’s page
            <ArrowUpRightIcon className="size-3.5" />
          </a>
        </p>
      </header>
      {examples.length === 0 && (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No examples yet. Export some from <code>src/gallery/examples/{name}.tsx</code>, and they show here.
        </p>
      )}
      {examples.map((example) => (
        <State key={example.title} example={example} />
      ))}
      <section className="grid gap-3">
        <h2 className="font-medium">Parts</h2>
        <ul className="flex flex-wrap gap-2 text-sm">
          {parts.map((part) => (
            <li key={part}>
              <code className="rounded-md bg-muted px-1.5 py-0.5">{part}</code>
            </li>
          ))}
        </ul>
        <Code summary="Its source" code={source} />
      </section>
    </>
  );
}

/** One example, with its code. */
export function State({ example: { title, note, code, Preview } }: { example: Example }) {
  return (
    <section className="grid min-w-0 content-start gap-3">
      <div className="grid gap-1">
        <h2 className="font-medium">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      <div className="overflow-hidden rounded-2xl border">
        <div className="flex min-h-40 items-center justify-center overflow-x-auto p-6 sm:p-10">
          <Preview />
        </div>
      </div>
      <Code summary="Code" code={code} />
    </section>
  );
}

function Code({ summary, code }: { summary: string; code: string }) {
  return (
    <details className="min-w-0 text-sm">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{summary}</summary>
      <pre className="mt-2 max-h-96 overflow-auto rounded-2xl bg-muted/50 p-4 text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </details>
  );
}
