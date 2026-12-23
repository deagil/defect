import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export const about =
  "Something the person should know that belongs to the page. For the result of a click, use a toast.";

export function Default() {
  return (
    <Alert className="max-w-md">
      <InfoIcon />
      <AlertTitle>Your trial ends on Friday</AlertTitle>
      <AlertDescription>Add a card to keep your projects. Nothing is charged before then.</AlertDescription>
    </Alert>
  );
}

export function Destructive() {
  return (
    <Alert variant="destructive" className="max-w-md">
      <TriangleAlertIcon />
      <AlertTitle>The payment did not go through</AlertTitle>
      <AlertDescription>Your bank refused it. Try another card.</AlertDescription>
    </Alert>
  );
}

export function WithAnAction() {
  return (
    <Alert className="max-w-md">
      <InfoIcon />
      <AlertTitle>A new version is ready</AlertTitle>
      <AlertDescription>Reload to use it.</AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline">
          Reload
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function TitleOnly() {
  return (
    <Alert className="max-w-md">
      <AlertTitle>Everything is up to date.</AlertTitle>
    </Alert>
  );
}
