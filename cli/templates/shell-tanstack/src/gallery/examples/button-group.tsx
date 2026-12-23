import { ChevronDownIcon, MinusIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupSeparator, ButtonGroupText } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";

export const about = "Buttons that belong together, joined into one shape.";

export function Default() {
  return (
    <ButtonGroup>
      <Button variant="outline">Day</Button>
      <Button variant="outline">Week</Button>
      <Button variant="outline">Month</Button>
    </ButtonGroup>
  );
}

export function Split() {
  return (
    <ButtonGroup>
      <Button variant="secondary">Publish</Button>
      <ButtonGroupSeparator />
      <Button variant="secondary" size="icon" aria-label="More ways to publish">
        <ChevronDownIcon />
      </Button>
    </ButtonGroup>
  );
}

export function Vertical() {
  return (
    <ButtonGroup orientation="vertical" aria-label="Zoom">
      <Button variant="outline" size="icon" aria-label="Zoom in">
        <PlusIcon />
      </Button>
      <Button variant="outline" size="icon" aria-label="Zoom out">
        <MinusIcon />
      </Button>
    </ButtonGroup>
  );
}

export function WithTextAndAnInput() {
  return (
    <ButtonGroup>
      <ButtonGroupText>https://</ButtonGroupText>
      <Input aria-label="Address" placeholder="example.com" />
      <Button variant="outline">Go</Button>
    </ButtonGroup>
  );
}
