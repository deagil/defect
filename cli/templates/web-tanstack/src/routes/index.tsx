import { createFileRoute } from "@tanstack/react-router";
import { ApiStatus, health } from "@/components/api-status";

export const Route = createFileRoute("/")({
  // The page arrives with this in it. If the API cannot be reached, the page asks again by itself.
  loader: ({ context }) => context.queryClient.prefetchQuery(health),
  component: Home,
});

function Home() {
  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-8">
      <h1 className="text-2xl font-semibold">defect-app</h1>
      <ApiStatus />
    </main>
  );
}
