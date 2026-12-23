import { FileTextIcon, SearchIcon } from "lucide-react";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

export const about = "What something did, a line for each step. The assistant shows its steps with it.";

export function Default() {
  return (
    <Trace className="max-w-sm">
      <TraceCollapsible defaultOpen>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <SearchIcon />
            </TraceIcon>
            <TraceTitle>Looked up late projects</TraceTitle>
            <TraceDescription>2 found</TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>Spring launch and Handbook</TraceCollapsibleContent>
      </TraceCollapsible>
      <div>
        <TraceLine>
          <TraceIcon>
            <FileTextIcon />
          </TraceIcon>
          <TraceTitle>Wrote a report</TraceTitle>
        </TraceLine>
      </div>
    </Trace>
  );
}

export function States() {
  return (
    <Trace className="max-w-sm">
      <TraceLine status="running">
        <TraceTitle>Sending the report</TraceTitle>
      </TraceLine>
      <TraceLine status="pending">
        <TraceTitle>Tell the team</TraceTitle>
      </TraceLine>
      <TraceLine status="error">
        <TraceTitle>The report was not sent</TraceTitle>
      </TraceLine>
    </Trace>
  );
}
