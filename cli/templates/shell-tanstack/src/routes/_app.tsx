import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useSession } from "@/shell/session";
import { Alone } from "@/shell/alone";
// defect:multi-tenant
import { FirstOrganisation, useOrganisation } from "@/shell/organisation";
// defect:end multi-tenant
import { Shell } from "@/shell/shell";
import { ToSignIn } from "@/shell/to-sign-in";

/** Every page in routes/_app/ is inside the shell, and only for people who are signed in. */
export const Route = createFileRoute("/_app")({
  // Lets the tab bar reach the bottom edge of a phone's screen.
  head: () => ({ meta: [{ name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" }] }),
  component: App,
});

function App() {
  const session = useSession();
  if (session.isPending) return <Loading />;
  if (session.isError) return <Unreachable retry={() => void session.refetch()} />;
  if (!session.data) return <ToSignIn />;
  // defect:multi-tenant
  return <InOrganisation />;
  // defect:end multi-tenant
  // defect:single-tenant
  // return (
  //   <Shell>
  //     <Outlet />
  //   </Shell>
  // );
  // defect:end single-tenant
}
// defect:multi-tenant

function InOrganisation() {
  const organisation = useOrganisation();
  if (organisation.isPending) return <Loading />;
  if (organisation.isError) return <Unreachable retry={() => void organisation.refetch()} />;
  if (!organisation.data) return <FirstOrganisation />;
  return (
    <Shell>
      <Outlet />
    </Shell>
  );
}
// defect:end multi-tenant

function Loading() {
  return (
    <p role="status" className="sr-only">
      Loading
    </p>
  );
}

function Unreachable({ retry }: { retry: () => void }) {
  return (
    <Alone title="The server cannot be reached" description="Your work is safe. Try again in a moment.">
      <Button onClick={retry}>Try again</Button>
    </Alone>
  );
}
