import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";

export const about =
  "A panel from an edge of the screen that can be swiped away. The shell uses it for dialogs on a phone.";

export function FromTheBottom() {
  return (
    <Drawer showSwipeHandle>
      <DrawerTrigger render={<Button variant="outline" />}>From the bottom</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Share the project</DrawerTitle>
          <DrawerDescription>Anyone with the link can read it.</DrawerDescription>
        </DrawerHeader>
        <DrawerFooter className="pt-4">
          <Button>Copy the link</Button>
          <DrawerClose render={<Button variant="outline" />}>Cancel</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export function FromTheSide() {
  return (
    <div className="flex flex-wrap gap-2">
      {(["left", "right"] as const).map((side) => (
        <Drawer key={side} swipeDirection={side}>
          <DrawerTrigger render={<Button variant="outline" />}>From the {side}</DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Details</DrawerTitle>
              <DrawerDescription>Made on Monday by Ada.</DrawerDescription>
            </DrawerHeader>
            <DrawerFooter>
              <DrawerClose render={<Button variant="outline" />}>Close</DrawerClose>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      ))}
    </div>
  );
}
