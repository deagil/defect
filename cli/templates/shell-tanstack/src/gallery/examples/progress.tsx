import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";

export const about = "How far along something is.";

export function Default() {
  return (
    <Progress value={65} className="w-full max-w-sm">
      <ProgressLabel>Uploading</ProgressLabel>
      <ProgressValue />
    </Progress>
  );
}

export function Values() {
  return (
    <div className="grid w-full max-w-sm gap-4">
      {[0, 25, 100].map((value) => (
        <Progress key={value} value={value} aria-label={`${value}%`} />
      ))}
    </div>
  );
}
