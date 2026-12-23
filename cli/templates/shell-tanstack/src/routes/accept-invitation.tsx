import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth";
import { answerOf, useSession } from "@/shell/session";
import { Alone } from "@/shell/alone";
import { FormError } from "@/shell/form";
import { ToSignIn } from "@/shell/to-sign-in";

/** Where an invitation's link goes. Its id is after the #, which browsers do not send to servers. */
export const Route = createFileRoute("/accept-invitation")({ component: AcceptInvitation });

function AcceptInvitation() {
  const { hash } = useLocation();
  const id = new URLSearchParams(hash).get("id");
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const accept = useMutation({
    mutationFn: (invitationId: string) => answerOf(authClient.organization.acceptInvitation({ invitationId })),
    onSuccess: async () => {
      // What was loaded belongs to the organisation they were in before.
      queryClient.clear();
      await navigate({ to: "/" });
    },
  });
  if (session.isPending) return null;
  if (!session.data) return <ToSignIn />;
  if (id === null) return <Alone title="This link is not complete" description="Open it again from the invitation." />;
  return (
    <Alone title="Join the organisation" description={`You are signed in as ${session.data.user.email}.`}>
      <FormError error={accept.error} />
      <Button size="lg" disabled={accept.isPending} onClick={() => accept.mutate(id)}>
        Accept the invitation
      </Button>
    </Alone>
  );
}
