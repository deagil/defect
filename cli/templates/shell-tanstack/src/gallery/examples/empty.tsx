import { FolderIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export const about = "In place of a list that has nothing in it yet: what will be here, and how to start.";

export function Default() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderIcon />
        </EmptyMedia>
        <EmptyTitle>No projects yet</EmptyTitle>
        <EmptyDescription>A project keeps its files and people in one place.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button>New project</Button>
      </EmptyContent>
    </Empty>
  );
}

export function WithABorder() {
  return (
    <Empty className="max-w-md border">
      <EmptyHeader>
        <EmptyTitle>Drop files here</EmptyTitle>
        <EmptyDescription>Up to 20 MB each.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
