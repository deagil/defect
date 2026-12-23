import { type FormEvent, type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { TextField } from "@/shell/form";

/** Nothing here is sent anywhere. */
const pretend = (done: string) => (event: FormEvent) => {
  event.preventDefault();
  toast.success(done);
};

export function SignInCode() {
  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle>Check your email</CardTitle>
        <CardDescription>We sent a code to ada@example.com.</CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center">
        <InputOTP maxLength={6} aria-label="Code" defaultValue="421">
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <InputOTPSlot key={index} index={index} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </CardContent>
      <CardFooter className="flex-col gap-2">
        <Button className="w-full">Sign in</Button>
        <Button variant="link">Send a new code</Button>
      </CardFooter>
    </Card>
  );
}

const accounts = [
  { value: "main", label: "Main account" },
  { value: "savings", label: "Savings" },
];

export function Payment() {
  const id = useId();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Send money</CardTitle>
        <CardDescription>It arrives within a day.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={pretend("The payment is on its way")}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-amount`}>Amount</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>£</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput id={`${id}-amount`} inputMode="decimal" defaultValue="1,200.00" />
              </InputGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-from`}>From</FieldLabel>
              <Select items={accounts} defaultValue="main">
                <SelectTrigger id={`${id}-from`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {accounts.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field data-invalid>
              <FieldLabel htmlFor={`${id}-to`}>To</FieldLabel>
              <Input id={`${id}-to`} aria-invalid defaultValue="12-34" />
              <FieldError>A sort code has six digits.</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
              <Textarea id={`${id}-note`} placeholder="What it is for" />
            </Field>
            <FieldLabel>
              <Checkbox />
              Repeat every month
            </FieldLabel>
            <div className="flex justify-end gap-2">
              <Button type="reset" variant="ghost">
                Clear
              </Button>
              <Button type="submit">Send</Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

const plans = [
  { value: "solo", title: "Solo", text: "One person, three projects", price: "Free" },
  { value: "team", title: "Team", text: "Up to twenty people", price: "£12" },
  { value: "company", title: "Company", text: "No limits, and a person to call", price: "£40" },
];

export function PlanChoice() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Choose a plan</CardTitle>
        <CardDescription>Change it whenever you like.</CardDescription>
      </CardHeader>
      <CardContent>
        <RadioGroup defaultValue="team" aria-label="Plan">
          {plans.map(({ value, title, text, price }) => (
            <FieldLabel key={value}>
              <Field orientation="horizontal">
                <RadioGroupItem value={value} aria-label={title} />
                <FieldContent>
                  <FieldTitle>{title}</FieldTitle>
                  <FieldDescription>{text}</FieldDescription>
                </FieldContent>
                <span className="tabular-nums">{price}</span>
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </CardContent>
      <CardFooter>
        <Button className="w-full">Continue</Button>
      </CardFooter>
    </Card>
  );
}

function Setting({ title, children, on = false }: { title: string; children: ReactNode; on?: boolean }) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        <FieldDescription>{children}</FieldDescription>
      </FieldContent>
      <Switch id={id} defaultChecked={on} />
    </Field>
  );
}

export function Notifications() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifications</CardTitle>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Setting title="Mentions" on>
            When someone writes your name.
          </Setting>
          <Setting title="Weekly report" on>
            Every Monday at nine.
          </Setting>
          <Setting title="News">What we have made lately.</Setting>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

export function Invite() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite someone</CardTitle>
        <CardDescription>They get an email with a link.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={pretend("The invitation was sent")}>
          <TextField name="email" type="email" label="Email" placeholder="grace@example.com" required />
          <Button type="submit" className="justify-self-start">
            Send the invitation
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
