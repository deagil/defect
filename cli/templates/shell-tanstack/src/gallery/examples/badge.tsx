import { CheckIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";

export const about = "A word or a number about the thing beside it, such as its status.";

export function Variants() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Badge>Default</Badge>
      <Badge variant="secondary">Secondary</Badge>
      <Badge variant="outline">Outline</Badge>
      <Badge variant="destructive">Destructive</Badge>
      <Badge variant="ghost">Ghost</Badge>
      <Badge variant="link">Link</Badge>
    </div>
  );
}

export function WithAnIcon() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge>
        <CheckIcon data-icon="inline-start" />
        Paid
      </Badge>
      <Badge variant="secondary">
        <Spinner data-icon="inline-start" />
        Sending
      </Badge>
      <Badge variant="outline">
        <span className="size-1.5 rounded-full bg-primary" />
        Live
      </Badge>
    </div>
  );
}

/** It has hover and focus styles of its own only when it is a link. */
export function AsALink() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge render={<a href="#badge" />}>Default</Badge>
      <Badge variant="secondary" render={<a href="#badge" />}>
        Secondary
      </Badge>
      <Badge variant="outline" render={<a href="#badge" />}>
        Outline
      </Badge>
    </div>
  );
}
