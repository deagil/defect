import { ChartColumnIcon, ListIcon } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const about = "Views of the same thing, one at a time. For places in the app, use the navigation.";

export function Default() {
  return (
    <Tabs defaultValue="open" className="w-full max-w-xs">
      <TabsList>
        <TabsTrigger value="open">Open</TabsTrigger>
        <TabsTrigger value="done">Done</TabsTrigger>
        <TabsTrigger value="all">All</TabsTrigger>
      </TabsList>
      <TabsContent value="open">Four are open.</TabsContent>
      <TabsContent value="done">Twelve are done.</TabsContent>
      <TabsContent value="all">Sixteen in all.</TabsContent>
    </Tabs>
  );
}

/** Over content that scrolls under it. */
export function Glass() {
  return (
    <Tabs defaultValue="open" className="w-full max-w-xs">
      <TabsList variant="glass">
        <TabsTrigger value="open">Open</TabsTrigger>
        <TabsTrigger value="done">Done</TabsTrigger>
      </TabsList>
      <TabsContent value="open">Four are open.</TabsContent>
      <TabsContent value="done">Twelve are done.</TabsContent>
    </Tabs>
  );
}

export function Line() {
  return (
    <Tabs defaultValue="open" className="w-full max-w-xs">
      <TabsList variant="line">
        <TabsTrigger value="open">Open</TabsTrigger>
        <TabsTrigger value="done">Done</TabsTrigger>
        <TabsTrigger value="all" disabled>
          Disabled
        </TabsTrigger>
      </TabsList>
      <TabsContent value="open">Four are open.</TabsContent>
      <TabsContent value="done">Twelve are done.</TabsContent>
    </Tabs>
  );
}

export function Vertical() {
  return (
    <Tabs defaultValue="list" orientation="vertical" className="w-full max-w-xs">
      <TabsList>
        <TabsTrigger value="list">
          <ListIcon />
          List
        </TabsTrigger>
        <TabsTrigger value="chart">
          <ChartColumnIcon />
          Chart
        </TabsTrigger>
      </TabsList>
      <TabsContent value="list">As a list.</TabsContent>
      <TabsContent value="chart">As a chart.</TabsContent>
    </Tabs>
  );
}
