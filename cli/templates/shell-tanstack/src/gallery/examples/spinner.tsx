import { Spinner } from "@/components/ui/spinner";

export const about = "Something is under way, and there is no telling how long it takes.";

export function Default() {
  return <Spinner />;
}

export function Sizes() {
  return (
    <div className="flex items-center gap-4">
      <Spinner className="size-3" />
      <Spinner />
      <Spinner className="size-6" />
      <Spinner className="size-8 text-muted-foreground" />
    </div>
  );
}
