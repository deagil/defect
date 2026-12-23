import { FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export const about = "One of a few choices, all in view. For more than about five, use a select.";

const choices = [
  { value: "all", label: "Everything" },
  { value: "mentions", label: "Only when I am mentioned" },
  { value: "none", label: "Nothing" },
];

export function Default() {
  return (
    <RadioGroup defaultValue="mentions" aria-label="Tell me about" className="w-fit">
      {choices.map(({ value, label }) => (
        <FieldLabel key={value}>
          <RadioGroupItem value={value} />
          {label}
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

export function Disabled() {
  return (
    <RadioGroup defaultValue="mentions" disabled aria-label="Disabled" className="w-fit">
      {choices.map(({ value, label }) => (
        <FieldLabel key={value}>
          <RadioGroupItem value={value} />
          {label}
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

export function Invalid() {
  return (
    <RadioGroup aria-label="Invalid" className="w-fit">
      {choices.map(({ value, label }) => (
        <FieldLabel key={value}>
          <RadioGroupItem value={value} aria-invalid />
          {label}
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
