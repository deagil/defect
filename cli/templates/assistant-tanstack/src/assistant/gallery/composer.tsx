import { Composer } from "../parts";

export const about = "Where the person writes. Enter sends, and Shift with Enter starts a new line.";

const nothing = () => {};

export function Ready() {
  return (
    <div className="w-full max-w-sm">
      <Composer busy={false} onSend={nothing} onStop={nothing} />
    </div>
  );
}

export function Busy() {
  return (
    <div className="w-full max-w-sm">
      <Composer busy onSend={nothing} onStop={nothing} />
    </div>
  );
}
