import { State } from "./detail";
import { assistantParts } from "./installed";

/** The chat beside the page, part by part. Its examples are in src/assistant/gallery, and come with the assistant. */
export default function AssistantParts() {
  return (
    <div className="mx-auto flex max-w-7xl gap-10">
      <nav aria-label="Parts" className="sticky top-18 hidden h-fit w-44 shrink-0 @4xl:block">
        <ul className="text-sm">
          {assistantParts.map(({ name, title }) => (
            <li key={name}>
              <a
                href={`#${name}`}
                className="flex h-8 items-center rounded-lg px-2 text-muted-foreground hover:text-foreground"
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="grid min-w-0 flex-1 gap-14">
        <header className="grid gap-1">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Assistant</h1>
          <p className="text-sm text-muted-foreground">
            {assistantParts.length === 0
              ? "This app has no assistant. Its parts show here once it does."
              : "The chat beside every page, in every state it can be in. Nothing here is sent."}
          </p>
        </header>
        {assistantParts.map(({ name, title, about, examples }) => (
          <section key={name} id={name} className="grid min-w-0 scroll-mt-18 gap-6">
            <div className="grid gap-1">
              <h2 className="font-heading text-lg font-semibold tracking-tight">{title}</h2>
              {about && <p className="max-w-prose text-sm text-muted-foreground">{about}</p>}
            </div>
            <div className="grid gap-x-6 gap-y-8 @5xl:grid-cols-2">
              {examples.map((example) => (
                <State key={example.title} example={example} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
