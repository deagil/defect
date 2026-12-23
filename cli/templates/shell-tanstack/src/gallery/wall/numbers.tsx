import { TrendingUpIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";

const months = [
  { month: "Jul", share: 58 },
  { month: "Aug", share: 74 },
  { month: "Sep", share: 66 },
  { month: "Oct", share: 88 },
  { month: "Nov", share: 71 },
  { month: "Dec", share: 100 },
];

export function Revenue() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Revenue</CardTitle>
        <CardDescription>The last six months</CardDescription>
        <CardAction>
          <Badge variant="secondary">
            <TrendingUpIcon data-icon="inline-start" />
            12%
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div role="img" aria-label="Revenue rose from July to December" className="flex h-44 gap-2">
          {months.map(({ month, share }) => (
            <div key={month} className="flex flex-1 flex-col gap-2 text-center">
              <div className="flex flex-1 items-end">
                <div className="w-full rounded-t-lg bg-chart-2" style={{ height: `${share}%` }} />
              </div>
              <span className="text-xs text-muted-foreground">{month}</span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Tile label="Next payout" value="4 January" note="Scheduled" />
          <Tile label="Plan" value="Team" note="Renews monthly" />
        </div>
      </CardContent>
      <CardFooter>
        <Button className="w-full">See the full report</Button>
      </CardFooter>
    </Card>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="grid gap-0.5 rounded-xl bg-muted/50 p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
      <span className="text-xs text-muted-foreground">{note}</span>
    </div>
  );
}

export function Balance() {
  return (
    <Card>
      <CardHeader>
        <CardDescription>Ready to pay out</CardDescription>
        <CardTitle className="text-4xl tracking-tight tabular-nums">£1,211.29</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Badge variant="outline">
          <span className="size-1.5 rounded-full bg-chart-2" />
          Waiting for your bank
        </Badge>
        <dl className="grid gap-2 rounded-xl bg-muted/50 p-4 tabular-nums">
          <Line label="Sales" value="£1,248.75" />
          <Line label="Fees" value="−£37.46" />
          <Separator className="my-1" />
          <Line label="In total" value="£1,211.29" strong />
        </dl>
        <p className="text-muted-foreground">Once your bank is connected, we pay out on the first of each month.</p>
      </CardContent>
    </Card>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold" : undefined}>{value}</dd>
    </div>
  );
}

const goals = [
  { name: "New customers", done: 273, of: 420 },
  { name: "Hours saved", done: 64, of: 200 },
];

export function Goals() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Goals</CardTitle>
        <CardDescription>How far you are this quarter.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {goals.map(({ name, done, of }) => {
          const percent = Math.round((done / of) * 100);
          return (
            <div key={name} className="grid gap-3 rounded-xl bg-muted/50 p-4">
              <div className="grid gap-1">
                <span className="text-xs text-muted-foreground">{name}</span>
                <span className="font-heading text-3xl font-semibold tabular-nums">{done}</span>
              </div>
              <Progress value={percent} aria-label={name} />
              <div className="flex justify-between text-muted-foreground tabular-nums">
                <span>{percent}% there</span>
                <span>of {of}</span>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

const usage = [
  { name: "Pictures", share: 38, colour: "bg-chart-1" },
  { name: "Documents", share: 26, colour: "bg-chart-2" },
  { name: "Video", share: 18, colour: "bg-chart-3" },
  { name: "Backups", share: 12, colour: "bg-chart-4" },
  { name: "Other", share: 6, colour: "bg-chart-5" },
];

/** All five of the theme's chart colours, next to each other. */
export function Usage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Storage</CardTitle>
        <CardDescription>32 of 50 GB used</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
          {usage.map(({ name, share, colour }) => (
            <div key={name} className={colour} style={{ width: `${share}%` }} />
          ))}
        </div>
        <ul className="grid gap-2">
          {usage.map(({ name, share, colour }) => (
            <li key={name} className="flex items-center gap-2">
              <span className={`size-2.5 rounded-full ${colour}`} />
              {name}
              <span className="ml-auto text-muted-foreground tabular-nums">{share}%</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
