import { createFileRoute } from "@tanstack/react-router";
import { ApiStatus } from "@/components/api-status";
import { useSession } from "@/shell/session";
import { Page } from "@/shell/page";

export const Route = createFileRoute("/_app/")({ component: Home, staticData: { title: "Home" } });

function Home() {
  const name = useSession().data?.user.name;
  return (
    <Page description={name === undefined ? undefined : `Welcome, ${name}.`}>
      <ApiStatus />
    </Page>
  );
}
