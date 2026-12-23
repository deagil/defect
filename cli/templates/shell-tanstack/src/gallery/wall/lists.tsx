import { FileTextIcon, FolderIcon, InfoIcon, MessageCircleIcon, TriangleAlertIcon, UploadIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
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
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Kbd } from "@/components/ui/kbd";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const people = [
  { name: "Ada Lovelace", initials: "AL", email: "ada@example.com", role: "owner" },
  { name: "Grace Hopper", initials: "GH", email: "grace@example.com", role: "admin" },
  { name: "Katherine Johnson", initials: "KJ", email: "katherine@example.com", role: "member" },
];

export function Team() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <CardDescription>Who can work on this project.</CardDescription>
        <CardAction>
          <Button size="sm" variant="outline">
            Invite
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        {people.map(({ name, initials, email, role }) => (
          <div key={email} className="flex items-center gap-3">
            <Avatar>
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{name}</p>
              <p className="truncate text-muted-foreground">{email}</p>
            </div>
            <NativeSelect size="sm" aria-label={`Role of ${name}`} defaultValue={role}>
              <NativeSelectOption value="owner">Owner</NativeSelectOption>
              <NativeSelectOption value="admin">Admin</NativeSelectOption>
              <NativeSelectOption value="member">Member</NativeSelectOption>
            </NativeSelect>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function Messages() {
  return (
    <div className="grid gap-3">
      <Alert>
        <InfoIcon />
        <AlertTitle>Your trial ends on Friday</AlertTitle>
        <AlertDescription>Add a card to keep your projects.</AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>The payment did not go through</AlertTitle>
        <AlertDescription>Your bank refused it. Try another card.</AlertDescription>
      </Alert>
    </div>
  );
}

const events = [
  { icon: UploadIcon, title: "Ada added three files", when: "2 minutes ago" },
  { icon: MessageCircleIcon, title: "Grace left a comment", when: "An hour ago" },
  { icon: FileTextIcon, title: "Launch plan was approved", when: "Yesterday" },
];

export function Activity() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="all">
          <TabsList className="w-full">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="mine">Yours</TabsTrigger>
          </TabsList>
          <TabsContent value="all">
            <ItemGroup className="gap-2">
              {events.map(({ icon: Icon, title, when }) => (
                <Item key={title} size="sm" variant="muted">
                  <ItemMedia variant="icon">
                    <Icon />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{title}</ItemTitle>
                    <ItemDescription>{when}</ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          </TabsContent>
          <TabsContent value="mine" className="py-6 text-center text-muted-foreground">
            You have not done anything yet.
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

export function Loading() {
  return (
    <Card aria-busy>
      <CardHeader>
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
      </CardHeader>
      <CardContent className="grid gap-4">
        {people.map(({ email }) => (
          <div key={email} className="flex items-center gap-3">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="h-4 flex-1" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function NothingYet() {
  return (
    <Empty className="border p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderIcon />
        </EmptyMedia>
        <EmptyTitle>No projects yet</EmptyTitle>
        <EmptyDescription>A project keeps its files and people in one place.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button>
          New project
          <Kbd data-icon="inline-end">N</Kbd>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export function Access() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Website</CardTitle>
        <CardDescription>Changed two hours ago</CardDescription>
        <CardAction>
          <Badge variant="outline">Private</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>New pages for the spring launch, with the pictures from last week’s shoot.</CardContent>
      <CardFooter className="justify-between border-t">
        <AvatarGroup>
          {people.map(({ initials }) => (
            <Avatar key={initials} size="sm">
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
          ))}
          <AvatarGroupCount>+5</AvatarGroupCount>
        </AvatarGroup>
        <Button size="sm" variant="secondary">
          Open
        </Button>
      </CardFooter>
    </Card>
  );
}

export function DangerZone() {
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>Delete this project</ItemTitle>
        <ItemDescription>Its files go with it. This cannot be undone.</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button variant="destructive">Delete</Button>
      </ItemActions>
    </Item>
  );
}
