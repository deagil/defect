import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";

export const about = "The browser's own list to choose from. It is the better one on a phone, and for long lists.";

export function Default() {
  return (
    <NativeSelect aria-label="Role" defaultValue="member">
      <NativeSelectOption value="member">Member</NativeSelectOption>
      <NativeSelectOption value="admin">Admin</NativeSelectOption>
    </NativeSelect>
  );
}

export function States() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <NativeSelect aria-label="Small" size="sm">
        <NativeSelectOption>Small</NativeSelectOption>
      </NativeSelect>
      <NativeSelect aria-label="Disabled" disabled>
        <NativeSelectOption>Disabled</NativeSelectOption>
      </NativeSelect>
      <NativeSelect aria-label="Invalid" aria-invalid>
        <NativeSelectOption>Invalid</NativeSelectOption>
      </NativeSelect>
    </div>
  );
}

export function InGroups() {
  return (
    <NativeSelect aria-label="City">
      <NativeSelectOptGroup label="Scotland">
        <NativeSelectOption>Glasgow</NativeSelectOption>
        <NativeSelectOption>Stirling</NativeSelectOption>
      </NativeSelectOptGroup>
      <NativeSelectOptGroup label="Wales">
        <NativeSelectOption>Cardiff</NativeSelectOption>
      </NativeSelectOptGroup>
    </NativeSelect>
  );
}
