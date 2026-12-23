import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="mx-auto grid max-w-2xl justify-items-start gap-4 p-8">
      <h1 className="text-2xl font-semibold">defect-app</h1>
      <p className="text-muted-foreground">This page is apps/web/app/page.tsx.</p>
      <Button>A button</Button>
    </main>
  );
}
