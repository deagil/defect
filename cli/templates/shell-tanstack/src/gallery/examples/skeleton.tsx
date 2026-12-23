import { Skeleton } from "@/components/ui/skeleton";

export const about = "The shape of what is still loading, so that the page does not jump when it arrives.";

export function ListItem() {
  return (
    <div className="flex w-full max-w-xs items-center gap-3">
      <Skeleton className="size-10 rounded-full" />
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

export function Block() {
  return (
    <div className="grid w-full max-w-xs gap-3">
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}
