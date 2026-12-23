import { ChevronRightIcon, FileTextIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";

export const about = "One line of a list: a picture or icon, a title, a few words, and what can be done with it.";

export function Default() {
  return (
    <Item variant="outline" className="max-w-md">
      <ItemMedia variant="icon">
        <FileTextIcon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Launch plan</ItemTitle>
        <ItemDescription>Changed by Ada two hours ago</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="sm" variant="outline">
          Open
        </Button>
      </ItemActions>
    </Item>
  );
}

export function Variants() {
  return (
    <ItemGroup className="max-w-md">
      {(["default", "outline", "muted"] as const).map((variant) => (
        <Item key={variant} variant={variant}>
          <ItemContent>
            <ItemTitle className="capitalize">{variant}</ItemTitle>
            <ItemDescription>Changed by Ada two hours ago</ItemDescription>
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  );
}

export function Sizes() {
  return (
    <ItemGroup className="max-w-md">
      {(["default", "sm", "xs"] as const).map((size) => (
        <Item key={size} size={size} variant="outline">
          <ItemMedia variant="icon">
            <FileTextIcon />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Launch plan</ItemTitle>
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  );
}

export function AsLinks() {
  return (
    <div className="w-full max-w-md">
      {["Launch plan", "Budget"].map((title, index) => (
        <div key={title}>
          {index > 0 && <ItemSeparator />}
          <Item size="sm" render={<a href="#item" />}>
            <ItemContent>
              <ItemTitle>{title}</ItemTitle>
            </ItemContent>
            <ItemActions>
              <ChevronRightIcon className="size-4" />
            </ItemActions>
          </Item>
        </div>
      ))}
    </div>
  );
}
