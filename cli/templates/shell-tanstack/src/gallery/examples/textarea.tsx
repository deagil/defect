import { Textarea } from "@/components/ui/textarea";

export const about = "Text of more than a line. It grows with what is written.";

export function Default() {
  return <Textarea aria-label="Message" placeholder="Write a message" className="max-w-sm" />;
}

export function States() {
  return (
    <div className="grid w-full max-w-sm gap-3">
      <Textarea aria-label="Filled" defaultValue={"Filled in,\nover two lines."} />
      <Textarea aria-label="Disabled" disabled defaultValue="Disabled" />
      <Textarea aria-label="Invalid" aria-invalid defaultValue="Invalid" />
    </div>
  );
}
