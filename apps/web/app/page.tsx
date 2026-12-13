import { ClerkProvider } from "@clerk/nextjs";
import { ClerkHome, Home } from "@/components/home";

export default function Page() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return <Home mode="demo" />;
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return <Home mode="unconfigured" />;
  return (
    <ClerkProvider>
      <ClerkHome />
    </ClerkProvider>
  );
}
