import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "../components/ui/button";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const response = await fetch("/actions/health.get", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ping: "pong" }),
      });
      return response.json();
    },
  });

  return (
    <main>
      <h1>Workspace</h1>
      <p>{health.data ? JSON.stringify(health.data) : "Loading"}</p>
      <Button>Refresh</Button>
    </main>
  );
}
