"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

function describe(result: Awaited<ReturnType<typeof api.call<"health.get">>> | undefined): string {
  if (!result) return "Checking the API";
  return result.ok ? "The API is running" : `The API returned an error: ${result.error.message}`;
}

export function ApiStatus() {
  const health = useQuery({ queryKey: ["health"], queryFn: () => api.call("health.get", { ping: "web" }) });
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border p-4">
      <p role="status">{health.isError ? "The API cannot be reached" : describe(health.data)}</p>
      <Button disabled={health.isFetching} onClick={() => void health.refetch()}>
        Check again
      </Button>
    </div>
  );
}
