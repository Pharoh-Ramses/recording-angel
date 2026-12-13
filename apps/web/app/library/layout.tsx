import { ClerkProvider } from "@clerk/nextjs";

export default function LibraryLayout({ children }: { children: React.ReactNode }) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_DEMO_MODE === "true") {
    return (
      <main className="center panel">
        <h1>Library unavailable</h1>
        <a className="secondary compact" href="/">
          Back home
        </a>
      </main>
    );
  }
  return <ClerkProvider>{children}</ClerkProvider>;
}
