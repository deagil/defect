import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const about = "One of several choices, in a list styled as the app. On a phone, a native select is easier.";

const plans = [
  { value: "solo", label: "Solo" },
  { value: "team", label: "Team" },
  { value: "company", label: "Company" },
];
const items = plans.map(({ value, label }) => (
  <SelectItem key={value} value={value}>
    {label}
  </SelectItem>
));

export function Default() {
  return (
    <Select items={plans} defaultValue="team">
      <SelectTrigger aria-label="Plan" className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>{items}</SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function States() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Select items={plans}>
        <SelectTrigger aria-label="Empty">
          <SelectValue placeholder="Choose a plan" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>{items}</SelectGroup>
        </SelectContent>
      </Select>
      <Select items={plans} defaultValue="solo">
        <SelectTrigger aria-label="Small" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>{items}</SelectGroup>
        </SelectContent>
      </Select>
      <Select items={plans}>
        <SelectTrigger aria-label="Invalid" aria-invalid>
          <SelectValue placeholder="Invalid" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>{items}</SelectGroup>
        </SelectContent>
      </Select>
      <Select items={plans} defaultValue="team" disabled>
        <SelectTrigger aria-label="Disabled">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>{items}</SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

export function InGroups() {
  return (
    <Select>
      <SelectTrigger aria-label="City" className="w-44">
        <SelectValue placeholder="Choose a city" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Scotland</SelectLabel>
          <SelectItem value="glasgow">Glasgow</SelectItem>
          <SelectItem value="stirling">Stirling</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Wales</SelectLabel>
          <SelectItem value="cardiff">Cardiff</SelectItem>
          <SelectItem value="newport" disabled>
            Newport
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
