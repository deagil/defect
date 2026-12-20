import { createFileRoute } from "@tanstack/react-router";
import { ApiStatus } from "@/components/api-status";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-8">
      <h1 className="text-2xl font-semibold">dstack-app</h1>
      <ApiStatus />
    </main>
  );
}
