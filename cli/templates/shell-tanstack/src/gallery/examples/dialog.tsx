import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TextField } from "@/shell/form";

export const about = "Something short to do without leaving the page. In a page, use the shell's ResponsiveDialog.";

export function Default() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>Rename the project</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename the project</DialogTitle>
          <DialogDescription>Everyone in it sees the new name.</DialogDescription>
        </DialogHeader>
        <TextField name="name" label="Name" defaultValue="Website" />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <DialogClose render={<Button />}>Save</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WithoutACloseButton() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>What is new</DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>What is new</DialogTitle>
          <DialogDescription>You can now share a project with a link.</DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}

export function WithLongContent() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>Read the terms</DialogTrigger>
      <DialogContent className="max-h-[70dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Terms</DialogTitle>
        </DialogHeader>
        {Array.from({ length: 20 }, (_, index) => (
          <p key={index}>{index + 1}. What you put in stays yours, and you can take it with you at any time.</p>
        ))}
      </DialogContent>
    </Dialog>
  );
}
