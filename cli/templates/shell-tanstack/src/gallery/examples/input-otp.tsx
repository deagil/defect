import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";

export const about = "A code that was sent to someone, one character to a box. Signing in uses it.";

const three = [0, 1, 2];

export function Default() {
  return (
    <InputOTP maxLength={6} aria-label="Code">
      <InputOTPGroup>
        {[...three, 3, 4, 5].map((index) => (
          <InputOTPSlot key={index} index={index} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  );
}

export function InTwoGroups() {
  return (
    <InputOTP maxLength={6} aria-label="Code in two groups" defaultValue="1234">
      <InputOTPGroup>
        {three.map((index) => (
          <InputOTPSlot key={index} index={index} />
        ))}
      </InputOTPGroup>
      <InputOTPSeparator />
      <InputOTPGroup>
        {three.map((index) => (
          <InputOTPSlot key={index} index={index + 3} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  );
}

export function Invalid() {
  return (
    <InputOTP maxLength={3} aria-label="Invalid code" defaultValue="123">
      <InputOTPGroup>
        {three.map((index) => (
          <InputOTPSlot key={index} index={index} aria-invalid />
        ))}
      </InputOTPGroup>
    </InputOTP>
  );
}

export function Disabled() {
  return (
    <InputOTP maxLength={3} aria-label="Disabled code" defaultValue="123" disabled>
      <InputOTPGroup>
        {three.map((index) => (
          <InputOTPSlot key={index} index={index} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  );
}
