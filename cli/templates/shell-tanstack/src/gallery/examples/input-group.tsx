import { CopyIcon, MailIcon, SearchIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";

export const about = "An input with an icon, a unit or a button inside its edge.";

export function Default() {
  return (
    <InputGroup className="max-w-xs">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput aria-label="Search" placeholder="Search" />
      <InputGroupAddon align="inline-end">
        <Kbd>⌘K</Kbd>
      </InputGroupAddon>
    </InputGroup>
  );
}

export function WithTextAndButtons() {
  return (
    <div className="grid w-full max-w-xs gap-3">
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>£</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput aria-label="Amount" placeholder="0.00" />
        <InputGroupAddon align="inline-end">
          <InputGroupText>GBP</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      <InputGroup>
        <InputGroupInput aria-label="Link" readOnly defaultValue="example.com/p/website" />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Copy">
            <CopyIcon />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export function States() {
  return (
    <div className="grid w-full max-w-xs gap-3">
      <InputGroup>
        <InputGroupInput aria-label="Checking" defaultValue="Checking" />
        <InputGroupAddon align="inline-end">
          <Spinner />
        </InputGroupAddon>
      </InputGroup>
      <InputGroup>
        <InputGroupAddon>
          <MailIcon />
        </InputGroupAddon>
        <InputGroupInput aria-label="Invalid" aria-invalid defaultValue="Invalid" />
      </InputGroup>
      <InputGroup data-disabled>
        <InputGroupAddon>
          <MailIcon />
        </InputGroupAddon>
        <InputGroupInput aria-label="Disabled" disabled defaultValue="Disabled" />
      </InputGroup>
    </div>
  );
}

export function WithATextarea() {
  return (
    <InputGroup className="max-w-sm">
      <InputGroupTextarea aria-label="Comment" placeholder="Write a comment" />
      <InputGroupAddon align="block-end">
        <InputGroupText>0 of 500</InputGroupText>
        <InputGroupButton variant="default" className="ml-auto">
          Send
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
