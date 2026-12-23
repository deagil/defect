import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const about = "Things that are compared by the same few facts.";

const invoices = [
  { number: "INV-031", status: "Paid", amount: "£250.00" },
  { number: "INV-032", status: "Sent", amount: "£150.00" },
  { number: "INV-033", status: "Late", amount: "£350.00" },
];

export function Default() {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Invoice</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Amount</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {invoices.map(({ number, status, amount }) => (
          <TableRow key={number}>
            <TableCell className="font-medium">{number}</TableCell>
            <TableCell>
              <Badge variant={status === "Late" ? "destructive" : "secondary"}>{status}</Badge>
            </TableCell>
            <TableCell className="text-right tabular-nums">{amount}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function WithATotal() {
  return (
    <Table>
      <TableCaption>Invoices of this month</TableCaption>
      <TableBody>
        {invoices.map(({ number, amount }) => (
          <TableRow key={number}>
            <TableCell>{number}</TableCell>
            <TableCell className="text-right tabular-nums">{amount}</TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Total</TableCell>
          <TableCell className="text-right tabular-nums">£750.00</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

export function WithASelectedRow() {
  return (
    <Table>
      <TableBody>
        {invoices.map(({ number, status }, index) => (
          <TableRow key={number} data-state={index === 1 ? "selected" : undefined}>
            <TableCell>{number}</TableCell>
            <TableCell>{status}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
