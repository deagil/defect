import type { ReactNode } from "react";
import { Access, Activity, DangerZone, Loading, Messages, NothingYet, Team } from "./wall/lists";
import { Invite, Notifications, Payment, PlanChoice, SignInCode } from "./wall/forms";
import { Balance, Goals, Revenue, Usage } from "./wall/numbers";
import { Controls, Places } from "./wall/controls";
import { ListPage, SettingsPage } from "./wall/pages";

/**
 * Pieces of a made-up app, side by side, to judge the theme as a whole. Each is built as a real page
 * would build it: from the parts in components/ui and the theme's colours, and nothing else.
 */
export default function Wall() {
  return (
    <div className="mx-auto grid max-w-[100rem] gap-10">
      <h1 className="sr-only">Overview</h1>
      <div className="gap-4 *:mb-4 *:break-inside-avoid @2xl:columns-2 @5xl:columns-3 @min-[88rem]:columns-4">
        <Controls />
        <Places />
        <Goals />
        <SignInCode />
        <Revenue />
        <Access />
        <Balance />
        <Team />
        <Messages />
        <Payment />
        <Usage />
        <PlanChoice />
        <Loading />
        <Notifications />
        <Activity />
        <NothingYet />
        <Invite />
        <DangerZone />
      </div>
      <Whole title="A page with a list">
        <ListPage />
      </Whole>
      <Whole title="A page with settings">
        <SettingsPage />
      </Whole>
    </div>
  );
}

function Whole({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <div className="overflow-hidden rounded-2xl border bg-background p-4 sm:p-8">{children}</div>
    </section>
  );
}
