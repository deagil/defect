import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export const about =
  "What came of something the person did. It goes away by itself, so nothing that matters is only here.";

export function Default() {
  return (
    <Button variant="outline" onClick={() => toast("The project was renamed")}>
      Show a toast
    </Button>
  );
}

export function Kinds() {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {(["success", "info", "warning", "error", "loading"] as const).map((kind) => (
        <Button key={kind} variant="outline" className="capitalize" onClick={() => toast[kind](`This is ${kind}`)}>
          {kind}
        </Button>
      ))}
    </div>
  );
}

export function WithMore() {
  return (
    <Button
      variant="outline"
      onClick={() =>
        toast("The file was removed", {
          description: "It stays in the bin for thirty days.",
          action: { label: "Undo", onAction: () => toast.success("The file is back") },
        })
      }
    >
      Show a toast with an action
    </Button>
  );
}
