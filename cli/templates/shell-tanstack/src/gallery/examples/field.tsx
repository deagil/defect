import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";

export const about = "A control with its label, its hint and what is wrong with it. Every form is made of these.";

export function Default() {
  return (
    <Field className="max-w-sm">
      <FieldLabel htmlFor="field-name">Name</FieldLabel>
      <Input id="field-name" placeholder="Ada Lovelace" />
      <FieldDescription>As others will see it.</FieldDescription>
    </Field>
  );
}

export function Invalid() {
  return (
    <Field data-invalid className="max-w-sm">
      <FieldLabel htmlFor="field-email">Email</FieldLabel>
      <Input id="field-email" aria-invalid defaultValue="ada@" />
      <FieldError>That is not a whole email address.</FieldError>
    </Field>
  );
}

export function Disabled() {
  return (
    <Field data-disabled className="max-w-sm">
      <FieldLabel htmlFor="field-plan">Plan</FieldLabel>
      <Input id="field-plan" disabled defaultValue="Team" />
      <FieldDescription>Only an owner can change it.</FieldDescription>
    </Field>
  );
}

export function Horizontal() {
  return (
    <Field orientation="horizontal" className="max-w-sm">
      <FieldContent>
        <FieldLabel htmlFor="field-public">Public</FieldLabel>
        <FieldDescription>Anyone with the link can read it.</FieldDescription>
      </FieldContent>
      <Switch id="field-public" />
    </Field>
  );
}

export function Set() {
  return (
    <FieldSet className="w-full max-w-sm">
      <FieldLegend>Address</FieldLegend>
      <FieldDescription>Where we send your invoices.</FieldDescription>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="field-street">Street</FieldLabel>
          <Input id="field-street" />
        </Field>
        <FieldSeparator>or</FieldSeparator>
        <Field>
          <FieldLabel htmlFor="field-box">Post office box</FieldLabel>
          <Input id="field-box" />
        </Field>
      </FieldGroup>
    </FieldSet>
  );
}

/** A label around a whole field makes a card that can be pressed anywhere. */
export function ChoiceCards() {
  return (
    <RadioGroup defaultValue="team" className="max-w-sm">
      {[
        { value: "solo", title: "Solo", text: "For one person." },
        { value: "team", title: "Team", text: "For up to twenty people." },
      ].map(({ value, title, text }) => (
        <FieldLabel key={value}>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>{title}</FieldTitle>
              <FieldDescription>{text}</FieldDescription>
            </FieldContent>
            <RadioGroupItem value={value} aria-label={title} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
