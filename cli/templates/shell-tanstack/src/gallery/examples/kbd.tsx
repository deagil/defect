import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";

export const about = "A key to press.";

export function Default() {
  return (
    <KbdGroup>
      <Kbd>Ctrl</Kbd>
      <Kbd>K</Kbd>
    </KbdGroup>
  );
}

export function InAButton() {
  return (
    <Button variant="outline">
      Accept
      <Kbd data-icon="inline-end">⏎</Kbd>
    </Button>
  );
}
