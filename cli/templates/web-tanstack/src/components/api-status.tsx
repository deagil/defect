import { queryOptions, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export const health = queryOptions({
  queryKey: ["health"],
  queryFn: () => api.call("health.get", { ping: "web" }),
});

function describe(result: Awaited<ReturnType<typeof api.call<"health.get">>> | undefined): string {
  if (!result) return "Checking the API";
  return result.ok ? "The API is running" : `The API returned an error: ${result.error.message}`;
}

export function ApiStatus() {
  const status = useQuery(health);
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border p-4">
      <p role="status">{status.isError ? "The API cannot be reached" : describe(status.data)}</p>
      <Button disabled={status.isFetching} onClick={() => void status.refetch()}>
        Check again
      </Button>
    </div>
  );
}
