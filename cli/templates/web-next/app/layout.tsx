import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import { WebMcp } from "@/components/web-mcp";
import "./globals.css";

export const metadata: Metadata = { title: "dstack-app" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
        <WebMcp />
      </body>
    </html>
  );
}
