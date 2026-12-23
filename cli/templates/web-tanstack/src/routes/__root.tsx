import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { useState } from "react";
import { WebMcp } from "@/components/web-mcp";
// defect:feature shell
import { themeScript, useTheme } from "@/shell/theme";
// defect:end shell
import styles from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "defect-app" },
    ],
    links: [{ rel: "stylesheet", href: styles }],
    // defect:feature shell
    scripts: [{ children: themeScript }],
    // defect:end shell
  }),
  component: Root,
  notFoundComponent: () => <p className="p-8">Page not found.</p>,
});

function Root() {
  const [queryClient] = useState(() => new QueryClient());
  // defect:feature shell
  useTheme();
  // defect:end shell
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <QueryClientProvider client={queryClient}>
          <Outlet />
        </QueryClientProvider>
        <WebMcp />
        <Scripts />
      </body>
    </html>
  );
}
