import { ApiStatus } from "@/components/api-status";

export default function HomePage() {
  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-8">
      <h1 className="text-2xl font-semibold">defect-app</h1>
      <ApiStatus />
    </main>
  );
}
