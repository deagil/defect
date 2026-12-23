import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const about = "A surface for one thing and what can be done with it.";

export function Default() {
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Weekly report</CardTitle>
        <CardDescription>Sent every Monday at nine.</CardDescription>
        <CardAction>
          <Button size="sm" variant="ghost">
            Edit
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>It goes to the six people who follow this project.</CardContent>
      <CardFooter className="gap-2">
        <Button size="sm">Send now</Button>
        <Button size="sm" variant="outline">
          Pause
        </Button>
      </CardFooter>
    </Card>
  );
}

export function Small() {
  return (
    <Card size="sm" className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Weekly report</CardTitle>
        <CardDescription>Sent every Monday at nine.</CardDescription>
      </CardHeader>
      <CardContent>It goes to the six people who follow this project.</CardContent>
    </Card>
  );
}

export function WithALineAboveTheFooter() {
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Storage</CardTitle>
      </CardHeader>
      <CardContent>12 of 50 GB used.</CardContent>
      <CardFooter className="border-t">
        <Button variant="outline" className="w-full">
          Get more
        </Button>
      </CardFooter>
    </Card>
  );
}

export function WithAPicture() {
  return (
    <Card className="w-full max-w-sm pt-0">
      <div className="h-32 bg-linear-to-br from-chart-1 to-chart-4" />
      <CardHeader>
        <CardTitle>Autumn collection</CardTitle>
        <CardDescription>24 photos</CardDescription>
      </CardHeader>
    </Card>
  );
}
