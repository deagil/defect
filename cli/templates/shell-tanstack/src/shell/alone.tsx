import type { ReactNode } from "react";

/** A page outside the app's frame, for someone who is not in yet. */
export function Alone({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-6 p-6">
      <header className="grid gap-1 text-center">
        <h1 className="font-heading text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-balance text-muted-foreground">{description}</p>}
      </header>
      {children}
    </main>
  );
}
